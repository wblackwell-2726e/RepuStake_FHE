pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";


contract RepuStakeFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error InvalidBatchState();
    error ReplayAttempt();
    error StateMismatch();
    error InvalidProof();
    error NotInitialized();
    error InvalidParameter();

    address public owner;
    mapping(address => bool) public isProvider;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    struct Batch {
        bool isOpen;
        uint256 totalStakedEncrypted;
        uint256 numStakers;
    }
    uint256 public currentBatchId;
    mapping(uint256 => Batch) public batches;

    struct StakerInfo {
        euint32 encryptedReputation;
        euint32 encryptedStakeAmount;
        euint32 encryptedWeightedStake;
    }
    mapping(uint256 => mapping(address => StakerInfo)) public stakers;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    event OwnershipTransferred(address indexed oldOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event ContractPaused();
    event ContractUnpaused();
    event CooldownSecondsUpdated(uint256 oldCooldown, uint256 newCooldown);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event ReputationStaked(address indexed staker, uint256 indexed batchId, bytes32 encryptedReputation, bytes32 encryptedStakeAmount);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 totalWeightedStake);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkCooldown(address user, bool isSubmission) {
        uint256 cooldown = isSubmission ? lastSubmissionTime[user] : lastDecryptionRequestTime[user];
        if (block.timestamp < cooldown + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        isProvider[owner] = true;
        cooldownSeconds = 60; 
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address oldOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(oldOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        if (!isProvider[provider]) {
            isProvider[provider] = true;
            emit ProviderAdded(provider);
        }
    }

    function removeProvider(address provider) external onlyOwner {
        if (isProvider[provider]) {
            isProvider[provider] = false;
            emit ProviderRemoved(provider);
        }
    }

    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit ContractPaused();
    }

    function unpause() external onlyOwner {
        if (!paused) revert Paused(); 
        paused = false;
        emit ContractUnpaused();
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        if (newCooldownSeconds == 0) revert InvalidParameter();
        uint256 oldCooldown = cooldownSeconds;
        cooldownSeconds = newCooldownSeconds;
        emit CooldownSecondsUpdated(oldCooldown, newCooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        if (batches[currentBatchId].isOpen) revert InvalidBatchState();
        currentBatchId++;
        batches[currentBatchId].isOpen = true;
        batches[currentBatchId].totalStakedEncrypted = 0;
        batches[currentBatchId].numStakers = 0;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        if (!batches[currentBatchId].isOpen) revert InvalidBatchState();
        batches[currentBatchId].isOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function stakeReputation(
        euint32 encryptedReputation,
        euint32 encryptedStakeAmount
    ) external onlyProvider whenNotPaused checkCooldown(msg.sender, true) {
        if (!batches[currentBatchId].isOpen) revert InvalidBatchState();
        _initIfNeeded(encryptedReputation);
        _initIfNeeded(encryptedStakeAmount);

        StakerInfo storage staker = stakers[currentBatchId][msg.sender];
        if (FHE.isInitialized(staker.encryptedReputation)) {
            revert InvalidBatchState(); 
        }

        euint32 memory encryptedWeightedStake = encryptedReputation.fheMul(encryptedStakeAmount);

        staker.encryptedReputation = encryptedReputation;
        staker.encryptedStakeAmount = encryptedStakeAmount;
        staker.encryptedWeightedStake = encryptedWeightedStake.toStorage();

        batches[currentBatchId].totalStakedEncrypted = FHE.add(
            FHE.asEuint32(batches[currentBatchId].totalStakedEncrypted),
            encryptedWeightedStake
        ).toUint256();
        batches[currentBatchId].numStakers++;

        lastSubmissionTime[msg.sender] = block.timestamp;
        emit ReputationStaked(msg.sender, currentBatchId, FHE.toBytes32(encryptedReputation), FHE.toBytes32(encryptedStakeAmount));
    }

    function requestBatchDecryption(uint256 batchId) external onlyOwner whenNotPaused checkCooldown(address(0), false) {
        if (batches[batchId].isOpen) revert InvalidBatchState();
        if (batches[batchId].numStakers == 0) revert InvalidBatchState();

        euint32 memory totalWeightedStakeEncrypted = FHE.asEuint32(batches[batchId].totalStakedEncrypted);
        bytes32[] memory cts = new bytes32[](1);
        cts[0] = FHE.toBytes32(totalWeightedStakeEncrypted);

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        decryptionContexts[requestId] = DecryptionContext({ batchId: batchId, stateHash: stateHash, processed: false });
        lastDecryptionRequestTime[address(0)] = block.timestamp; 
        emit DecryptionRequested(requestId, batchId);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        if (decryptionContexts[requestId].processed) revert ReplayAttempt();

        uint256 batchId = decryptionContexts[requestId].batchId;
        euint32 memory totalWeightedStakeEncrypted = FHE.asEuint32(batches[batchId].totalStakedEncrypted);
        bytes32[] memory cts = new bytes32[](1);
        cts[0] = FHE.toBytes32(totalWeightedStakeEncrypted);

        bytes32 currentHash = _hashCiphertexts(cts);
        if (currentHash != decryptionContexts[requestId].stateHash) {
            revert StateMismatch();
        }

        if (!FHE.checkSignatures(requestId, cleartexts, proof)) {
            revert InvalidProof();
        }

        uint256 totalWeightedStake = abi.decode(cleartexts, (uint32));

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, batchId, totalWeightedStake);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 memory val) internal pure {
        if (!FHE.isInitialized(val)) revert NotInitialized();
    }

    function _requireInitialized(euint32 memory val) internal pure {
        if (!FHE.isInitialized(val)) revert NotInitialized();
    }
}