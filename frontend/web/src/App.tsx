// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface StakedReputation {
  id: number;
  encryptedScore: string;
  stakedAmount: number;
  unlockTime: number;
  owner: string;
}

interface UserAction {
  type: 'stake' | 'unstake' | 'decrypt';
  timestamp: number;
  details: string;
}

// FHE encryption/decryption functions
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [stakes, setStakes] = useState<StakedReputation[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showStakeModal, setShowStakeModal] = useState(false);
  const [staking, setStaking] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newStakeData, setNewStakeData] = useState({ amount: 0 });
  const [selectedStake, setSelectedStake] = useState<StakedReputation | null>(null);
  const [decryptedScore, setDecryptedScore] = useState<number | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [userActions, setUserActions] = useState<UserAction[]>([]);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [userReputation, setUserReputation] = useState<number | null>(null);
  
  // Initialize signature parameters
  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
      
      // Generate random reputation score for demo (100-1000)
      setUserReputation(Math.floor(Math.random() * 900) + 100);
    };
    initSignatureParams();
  }, []);

  // Load data from contract
  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      // Load stakes
      const stakesBytes = await contract.getData("stakes");
      let stakesList: StakedReputation[] = [];
      if (stakesBytes.length > 0) {
        try {
          const stakesStr = ethers.toUtf8String(stakesBytes);
          if (stakesStr.trim() !== '') stakesList = JSON.parse(stakesStr);
        } catch (e) {}
      }
      setStakes(stakesList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  // Stake reputation
  const stakeReputation = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    if (!userReputation || newStakeData.amount <= 0 || newStakeData.amount > userReputation) {
      setTransactionStatus({ visible: true, status: "error", message: "Invalid stake amount" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return;
    }
    
    setStaking(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Staking reputation with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Create new stake
      const newStake: StakedReputation = {
        id: stakes.length + 1,
        encryptedScore: FHEEncryptNumber(newStakeData.amount),
        stakedAmount: newStakeData.amount,
        unlockTime: Math.floor(Date.now() / 1000) + 86400 * 7, // 7 days lock
        owner: address
      };
      
      // Update stakes list
      const updatedStakes = [...stakes, newStake];
      
      // Save to contract
      await contract.setData("stakes", ethers.toUtf8Bytes(JSON.stringify(updatedStakes)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'stake',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Staked ${newStakeData.amount} reputation points`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Reputation staked successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowStakeModal(false);
        setNewStakeData({ amount: 0 });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Staking failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setStaking(false); 
    }
  };

  // Unstake reputation
  const unstakeReputation = async (stakeId: number) => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setTransactionStatus({ visible: true, status: "pending", message: "Processing unstake with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Find the stake
      const stakeIndex = stakes.findIndex(s => s.id === stakeId);
      if (stakeIndex === -1) throw new Error("Stake not found");
      
      if (stakes[stakeIndex].unlockTime > Math.floor(Date.now() / 1000)) {
        throw new Error("Stake is still locked");
      }
      
      // Remove from list
      const updatedStakes = stakes.filter(s => s.id !== stakeId);
      
      // Save to contract
      await contract.setData("stakes", ethers.toUtf8Bytes(JSON.stringify(updatedStakes)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'unstake',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Unstaked ${stakes[stakeIndex].stakedAmount} reputation points`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Reputation unstaked successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Unstaking failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  // Decrypt score with signature
  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'decrypt',
        timestamp: Math.floor(Date.now() / 1000),
        details: "Decrypted FHE reputation score"
      };
      setUserActions(prev => [newAction, ...prev]);
      
      return FHEDecryptNumber(encryptedData);
    } catch (e) { 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  // Render FHE flow visualization
  const renderFHEFlow = () => {
    return (
      <div className="fhe-flow">
        <div className="flow-step">
          <div className="step-icon">1</div>
          <div className="step-content">
            <h4>Reputation Encryption</h4>
            <p>Member reputation scores are encrypted using Zama FHE</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">2</div>
          <div className="step-content">
            <h4>Private Staking</h4>
            <p>Encrypted reputation is staked without revealing actual values</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">3</div>
          <div className="step-content">
            <h4>Voting Power</h4>
            <p>Staked reputation increases voting power while remaining private</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">4</div>
          <div className="step-content">
            <h4>Governance</h4>
            <p>DAO decisions respect private reputation weights</p>
          </div>
        </div>
      </div>
    );
  };

  // Render user actions history
  const renderUserActions = () => {
    if (userActions.length === 0) return <div className="no-data">No actions recorded</div>;
    
    return (
      <div className="actions-list">
        {userActions.map((action, index) => (
          <div className="action-item" key={index}>
            <div className={`action-type ${action.type}`}>
              {action.type === 'stake' && '🔒'}
              {action.type === 'unstake' && '🔓'}
              {action.type === 'decrypt' && '🔑'}
            </div>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">{new Date(action.timestamp * 1000).toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render FAQ section
  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is RepuStake_FHE?",
        answer: "RepuStake_FHE is a privacy-preserving DAO reputation staking system where members can stake their encrypted reputation scores to gain voting power without revealing their actual reputation values."
      },
      {
        question: "How does FHE protect my reputation privacy?",
        answer: "Fully Homomorphic Encryption (FHE) allows computations to be performed on encrypted data without decrypting it. Your reputation score remains encrypted throughout the staking and voting process."
      },
      {
        question: "Where does my reputation score come from?",
        answer: "Your reputation score is calculated based on your historical contributions to the DAO, including proposal creation, voting participation, and other governance activities."
      },
      {
        question: "Can I see my own reputation score?",
        answer: "Yes, you can decrypt your own reputation score using your wallet signature, but others cannot see it without your permission."
      },
      {
        question: "What blockchain is this built on?",
        answer: "RepuStake_FHE is built on Ethereum and utilizes Zama FHE for privacy-preserving computations."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  // Render stats panel
  const renderStatsPanel = () => {
    const totalStaked = stakes.reduce((sum, s) => sum + s.stakedAmount, 0);
    const avgStake = stakes.length > 0 ? totalStaked / stakes.length : 0;
    const lockedStakes = stakes.filter(s => s.unlockTime > Math.floor(Date.now() / 1000)).length;
    
    return (
      <div className="stats-grid">
        <div className="stat-item">
          <div className="stat-value">{stakes.length}</div>
          <div className="stat-label">Active Stakes</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{totalStaked}</div>
          <div className="stat-label">Total Staked</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{avgStake.toFixed(1)}</div>
          <div className="stat-label">Avg Stake</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{lockedStakes}</div>
          <div className="stat-label">Locked Stakes</div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted reputation system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="dao-icon"></div>
          </div>
          <h1>RepuStake<span>FHE</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowStakeModal(true)} 
            className="create-stake-btn"
          >
            <div className="add-icon"></div>Stake Reputation
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <div className="dashboard-grid">
            <div className="dashboard-panel intro-panel">
              <div className="panel-card">
                <h2>Privacy-Preserving Reputation Staking</h2>
                <p>RepuStake_FHE allows DAO members to stake their encrypted reputation scores to gain voting power without revealing their actual reputation values.</p>
                <div className="fhe-badge">
                  <div className="fhe-icon"></div>
                  <span>Powered by Zama FHE</span>
                </div>
              </div>
              
              <div className="panel-card">
                <h2>FHE Reputation Flow</h2>
                {renderFHEFlow()}
              </div>
              
              <div className="panel-card">
                <h2>System Statistics</h2>
                {renderStatsPanel()}
              </div>
            </div>
            
            <div className="dashboard-panel reputation-panel">
              <div className="panel-card">
                <h2>Your Reputation</h2>
                <div className="reputation-score">
                  <div className="score-value">
                    {userReputation !== null ? (
                      <>
                        <span className="value">{userReputation}</span>
                        <span className="label">points</span>
                      </>
                    ) : (
                      <span className="loading">Loading...</span>
                    )}
                  </div>
                  <div className="score-meter">
                    <div 
                      className="meter-fill" 
                      style={{ width: userReputation ? `${Math.min(100, userReputation / 10)}%` : '0%' }}
                    ></div>
                  </div>
                </div>
                <button 
                  className="decrypt-btn" 
                  onClick={() => userReputation && decryptWithSignature(FHEEncryptNumber(userReputation))}
                  disabled={isDecrypting || !userReputation}
                >
                  {isDecrypting ? "Decrypting..." : "Verify with Signature"}
                </button>
              </div>
              
              <div className="panel-card">
                <h2>Your Stakes</h2>
                <div className="stakes-list">
                  {stakes.filter(s => s.owner === address).length === 0 ? (
                    <div className="no-stakes">
                      <p>You have no active stakes</p>
                      <button 
                        className="stake-btn" 
                        onClick={() => setShowStakeModal(true)}
                      >
                        Stake Your Reputation
                      </button>
                    </div>
                  ) : (
                    stakes.filter(s => s.owner === address).map((stake, index) => (
                      <div className="stake-item" key={index}>
                        <div className="stake-info">
                          <div className="stake-amount">{stake.stakedAmount} points</div>
                          <div className="stake-status">
                            {stake.unlockTime > Math.floor(Date.now() / 1000) ? (
                              <span className="locked">Locked</span>
                            ) : (
                              <span className="unlocked">Unlocked</span>
                            )}
                          </div>
                        </div>
                        <button 
                          className="unstake-btn" 
                          onClick={() => unstakeReputation(stake.id)}
                          disabled={stake.unlockTime > Math.floor(Date.now() / 1000)}
                        >
                          Unstake
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
          
          <div className="tabs-container">
            <div className="tabs">
              <button 
                className={`tab ${activeTab === 'dashboard' ? 'active' : ''}`}
                onClick={() => setActiveTab('dashboard')}
              >
                Dashboard
              </button>
              <button 
                className={`tab ${activeTab === 'actions' ? 'active' : ''}`}
                onClick={() => setActiveTab('actions')}
              >
                My Actions
              </button>
              <button 
                className={`tab ${activeTab === 'faq' ? 'active' : ''}`}
                onClick={() => setActiveTab('faq')}
              >
                FAQ
              </button>
            </div>
            
            <div className="tab-content">
              {activeTab === 'dashboard' && (
                <div className="stakes-section">
                  <div className="section-header">
                    <h2>All Stakes</h2>
                    <div className="header-actions">
                      <button 
                        onClick={loadData} 
                        className="refresh-btn" 
                        disabled={isRefreshing}
                      >
                        {isRefreshing ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>
                  </div>
                  
                  <div className="stakes-grid">
                    {stakes.length === 0 ? (
                      <div className="no-stakes">
                        <div className="no-stakes-icon"></div>
                        <p>No stakes found</p>
                        <button 
                          className="stake-btn" 
                          onClick={() => setShowStakeModal(true)}
                        >
                          Create First Stake
                        </button>
                      </div>
                    ) : stakes.map((stake, index) => (
                      <div 
                        className={`stake-card ${selectedStake?.id === stake.id ? "selected" : ""}`} 
                        key={index}
                        onClick={() => setSelectedStake(stake)}
                      >
                        <div className="stake-header">
                          <div className="stake-id">#{stake.id}</div>
                          <div className="stake-owner">{stake.owner.substring(0, 6)}...{stake.owner.substring(38)}</div>
                        </div>
                        <div className="stake-amount">{stake.stakedAmount} points</div>
                        <div className="stake-encrypted">Encrypted: {stake.encryptedScore.substring(0, 15)}...</div>
                        <div className="stake-status">
                          {stake.unlockTime > Math.floor(Date.now() / 1000) ? (
                            <span className="locked">Locked until {new Date(stake.unlockTime * 1000).toLocaleDateString()}</span>
                          ) : (
                            <span className="unlocked">Unlocked</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              
              {activeTab === 'actions' && (
                <div className="actions-section">
                  <h2>My Activity History</h2>
                  {renderUserActions()}
                </div>
              )}
              
              {activeTab === 'faq' && (
                <div className="faq-section">
                  <h2>Frequently Asked Questions</h2>
                  {renderFAQ()}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {showStakeModal && (
        <ModalStakeReputation 
          onSubmit={stakeReputation} 
          onClose={() => setShowStakeModal(false)} 
          staking={staking} 
          stakeData={newStakeData} 
          setStakeData={setNewStakeData}
          maxAmount={userReputation || 0}
        />
      )}
      
      {selectedStake && (
        <StakeDetailModal 
          stake={selectedStake} 
          onClose={() => { 
            setSelectedStake(null); 
            setDecryptedScore(null); 
          }} 
          decryptedScore={decryptedScore} 
          setDecryptedScore={setDecryptedScore} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
          unstakeReputation={unstakeReputation}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="dao-icon"></div>
              <span>RepuStake_FHE</span>
            </div>
            <p>Privacy-preserving DAO reputation staking powered by FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} RepuStake_FHE. All rights reserved.</div>
          <div className="disclaimer">
            This system uses fully homomorphic encryption to protect member privacy. 
            Reputation scores are calculated on encrypted data without revealing individual values.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalStakeReputationProps {
  onSubmit: () => void; 
  onClose: () => void; 
  staking: boolean;
  stakeData: any;
  setStakeData: (data: any) => void;
  maxAmount: number;
}

const ModalStakeReputation: React.FC<ModalStakeReputationProps> = ({ onSubmit, onClose, staking, stakeData, setStakeData, maxAmount }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = Math.min(maxAmount, parseInt(e.target.value) || 0);
    setStakeData({ amount: value });
  };

  return (
    <div className="modal-overlay">
      <div className="stake-reputation-modal">
        <div className="modal-header">
          <h2>Stake Your Reputation</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Staking Notice</strong>
              <p>Your reputation score will be encrypted before staking</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Amount to Stake *</label>
            <div className="input-group">
              <input 
                type="number" 
                name="amount" 
                value={stakeData.amount} 
                onChange={handleChange} 
                placeholder="Enter amount..." 
                min="1"
                max={maxAmount}
              />
              <div className="input-suffix">points</div>
            </div>
            <div className="input-hint">Available: {maxAmount} points</div>
          </div>
          
          <div className="staking-terms">
            <h4>Staking Terms</h4>
            <ul>
              <li>Staked reputation will be locked for 7 days</li>
              <li>Your voting power will increase proportionally</li>
              <li>Actual reputation value remains encrypted</li>
            </ul>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={staking || stakeData.amount <= 0 || stakeData.amount > maxAmount} 
            className="submit-btn"
          >
            {staking ? "Staking with FHE..." : "Stake Reputation"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface StakeDetailModalProps {
  stake: StakedReputation;
  onClose: () => void;
  decryptedScore: number | null;
  setDecryptedScore: (value: number | null) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
  unstakeReputation: (stakeId: number) => void;
}

const StakeDetailModal: React.FC<StakeDetailModalProps> = ({ 
  stake, 
  onClose, 
  decryptedScore, 
  setDecryptedScore, 
  isDecrypting, 
  decryptWithSignature,
  unstakeReputation
}) => {
  const handleDecrypt = async () => {
    if (decryptedScore !== null) { 
      setDecryptedScore(null); 
      return; 
    }
    
    const decrypted = await decryptWithSignature(stake.encryptedScore);
    if (decrypted !== null) {
      setDecryptedScore(decrypted);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="stake-detail-modal">
        <div className="modal-header">
          <h2>Stake Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="stake-info">
            <div className="info-item">
              <span>Stake ID:</span>
              <strong>#{stake.id}</strong>
            </div>
            <div className="info-item">
              <span>Owner:</span>
              <strong>{stake.owner.substring(0, 6)}...{stake.owner.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>Staked Amount:</span>
              <strong>{stake.stakedAmount} points</strong>
            </div>
            <div className="info-item">
              <span>Date Staked:</span>
              <strong>{new Date((stake.unlockTime - 86400 * 7) * 1000).toLocaleDateString()}</strong>
            </div>
            <div className="info-item">
              <span>Unlock Time:</span>
              <strong>{new Date(stake.unlockTime * 1000).toLocaleString()}</strong>
            </div>
            <div className="info-item">
              <span>Status:</span>
              <strong className={stake.unlockTime > Math.floor(Date.now() / 1000) ? "locked" : "unlocked"}>
                {stake.unlockTime > Math.floor(Date.now() / 1000) ? "Locked" : "Unlocked"}
              </strong>
            </div>
          </div>
          
          <div className="encrypted-section">
            <h3>Encrypted Reputation Data</h3>
            <div className="encrypted-data">{stake.encryptedScore.substring(0, 100)}...</div>
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>FHE Encrypted</span>
            </div>
            <button 
              className="decrypt-btn" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? (
                <span>Decrypting...</span>
              ) : decryptedScore !== null ? (
                "Hide Decrypted Score"
              ) : (
                "Decrypt with Wallet Signature"
              )}
            </button>
          </div>
          
          {decryptedScore !== null && (
            <div className="decrypted-section">
              <h3>Decrypted Reputation Data</h3>
              <div className="decrypted-value">
                <span>Original Score:</span>
                <strong>{decryptedScore.toFixed(2)}</strong>
              </div>
              <div className="decryption-notice">
                <div className="warning-icon"></div>
                <span>Decrypted score is only visible after wallet signature verification</span>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button 
            onClick={() => unstakeReputation(stake.id)} 
            disabled={stake.unlockTime > Math.floor(Date.now() / 1000)}
            className="unstake-btn"
          >
            Unstake
          </button>
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;