const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const multer = require('multer');
const sharp = require('sharp');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const db = require('./database');

const app = express();
const PORT = 3000;
const SECRET_KEY = 'your_super_secret_key_change_this';

// 1. Ensure uploads directory exists
if (!fs.existsSync('uploads')) {
    fs.mkdirSync('uploads');
}

// 2. MIDDLEWARE
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Request Logging
app.use((req, res, next) => {
    console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
    next();
});

// CSP Fix
app.use((req, res, next) => {
    res.setHeader("Content-Security-Policy", "default-src * 'unsafe-inline' 'unsafe-eval'; script-src * 'unsafe-inline' 'unsafe-eval'; connect-src * 'unsafe-inline'; img-src * data: blob: 'unsafe-inline'; frame-src *; style-src * 'unsafe-inline';");
    next();
});

// Rate Limiter
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: { error: 'Too many requests' }
});

const generateReferralCode = (username) => {
    const randomStr = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `${username.substring(0, 3).toUpperCase()}${randomStr}`;
};

// 3. API ROUTER
const apiRouter = express.Router();

// Health/Version Check
apiRouter.get('/version', (req, res) => res.json({ success: true, version: '2.0.2-final', status: 'online' }));

apiRouter.post('/register', authLimiter, async (req, res) => {
    const { fullname, username, phone, email, password } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 12);
        const referralCode = generateReferralCode(username);
        const signupBonus = 15; // New user signup bonus
        const sql = `INSERT INTO users (fullname, username, phone, email, password, referral_code, points, balance, spins_remaining) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
        db.run(sql, [fullname, username, phone, email, hashedPassword, referralCode, signupBonus, signupBonus / 10, 5], function (err) {
            if (err) return res.status(400).json({ error: 'Username or Email already exists.' });
            res.json({ success: true, userId: this.lastID, username, signupBonus });
        });
    } catch (error) { res.status(500).json({ error: 'Server error' }); }
});

apiRouter.post('/login', authLimiter, (req, res) => {
    const { identifier, password } = req.body;
    const sql = `SELECT * FROM users WHERE email = ? OR username = ? OR phone = ?`;
    db.get(sql, [identifier, identifier, identifier], async (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });
        try {
            const isMatch = await bcrypt.compare(password, user.password);
            if (!isMatch) return res.status(401).json({ error: 'Invalid password' });
            const token = jwt.sign({ id: user.id, username: user.username }, SECRET_KEY, { expiresIn: '24h' });
            res.json({
                success: true,
                token,
                user: {
                    id: user.id,
                    fullname: user.fullname,
                    username: user.username,
                    referralCode: user.referral_code,
                    points: user.points || 0,
                    balance: user.balance || 0,
                    spinsRemaining: user.spins_remaining,
                    consecutiveClaims: user.consecutive_claims
                }
            });
        } catch (e) { res.status(500).json({ error: 'Internal Error' }); }
    });
});

apiRouter.post('/verify-referral', async (req, res) => {
    const { username, referralCode } = req.body;
    
    // If no referral code provided, just create user without referral
    if (!referralCode || referralCode.trim() === '') {
        db.get('SELECT id, fullname, username, referral_code, points, balance, spins_remaining, consecutive_claims FROM users WHERE username = ?', [username], (err, user) => {
            if (err || !user) return res.status(500).json({ error: 'User not found' });
            const token = jwt.sign({ id: user.id, username: user.username }, SECRET_KEY, { expiresIn: '24h' });
            res.json({ 
                success: true, 
                message: 'Account created!', 
                token,
                user: {
                    id: user.id,
                    fullname: user.fullname,
                    username: user.username,
                    referralCode: user.referral_code,
                    points: user.points || 0,
                    balance: user.balance || 0,
                    spinsRemaining: user.spins_remaining,
                    consecutiveClaims: user.consecutive_claims
                }
            });
        });
        return;
    }
    
    db.get('SELECT username FROM users WHERE referral_code = ?', [referralCode], (err, row) => {
        if (err || !row) return res.status(400).json({ error: 'Invalid referral code' });
        
        // Don't allow self-referral
        if (row.username === username) return res.status(400).json({ error: 'You cannot use your own referral code' });
        
        db.run('UPDATE users SET referred_by = ? WHERE username = ?', [referralCode, username], (err) => {
            if (err) return res.status(500).json({ error: 'Update failed' });
            
            // Get the user data to return for auto-login
            db.get('SELECT id, fullname, username, referral_code, points, balance, spins_remaining, consecutive_claims FROM users WHERE username = ?', [username], (err, user) => {
                if (err || !user) return res.status(500).json({ error: 'User not found' });
                
                // Generate token for auto-login
                const token = jwt.sign({ id: user.id, username: user.username }, SECRET_KEY, { expiresIn: '24h' });
                
                res.json({ 
                    success: true, 
                    message: 'Referral linked!', 
                    token,
                    user: {
                        id: user.id,
                        fullname: user.fullname,
                        username: user.username,
                        referralCode: user.referral_code,
                        points: user.points || 0,
                        balance: user.balance || 0,
                        spinsRemaining: user.spins_remaining,
                        consecutiveClaims: user.consecutive_claims
                    }
                });
            });
        });
    });
});

apiRouter.get('/user/profile', (req, res) => {
    const { username } = req.query;
    db.get('SELECT id, fullname, username, referral_code, referred_by, balance, points, spins_remaining, last_spin_date, consecutive_claims, last_claim_date, last_daily_claim FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });
        res.json({ success: true, user });
    });
});

// Daily Check-in API
apiRouter.post('/daily-checkin', (req, res) => {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: 'Username required' });
    
    db.get('SELECT id, last_daily_claim FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });
        
        const today = new Date().toDateString();
        const lastClaim = user.last_daily_claim ? new Date(user.last_daily_claim).toDateString() : null;
        
        if (lastClaim === today) {
            return res.status(400).json({ error: 'You have already claimed your daily reward today!' });
        }
        
        const reward = 10; // Daily check-in reward
        
        db.run('UPDATE users SET points = points + ?, balance = balance + ?, last_daily_claim = CURRENT_TIMESTAMP WHERE id = ?', 
            [reward, reward / 10, user.id], (err) => {
                if (err) return res.status(500).json({ error: 'Failed to claim reward' });
                res.json({ success: true, message: `Daily reward of ${reward} PKR claimed!`, reward });
            });
    });
});

apiRouter.get('/tasks/available', (req, res) => {
    const { category } = req.query;
    let sql = 'SELECT * FROM available_tasks';
    let params = [];
    if (category) {
        sql += ' WHERE category = ?';
        params = [category];
    }
    db.all(sql, params, (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows || []);
    });
});

const upload = multer({
    storage: multer.diskStorage({
        destination: 'uploads/',
        filename: (req, file, cb) => cb(null, `ss-${Date.now()}${path.extname(file.originalname)}`)
    })
});

apiRouter.post('/tasks/submit', upload.single('screenshot'), async (req, res) => {
    const { username, availableTaskId } = req.body;
    console.log(`[SUBMISSION] User: ${username}, Task ID: ${availableTaskId}`);

    if (!req.file && req.body.requiresProof !== 'false') return res.status(400).json({ error: 'No screenshot provided' });

    // Convert to integer to prevent DB errors
    const taskId = parseInt(availableTaskId) || null;
    const requiresProof = req.body.requiresProof !== 'false';

    let finalPath = req.file ? req.file.path : null;

    if (requiresProof && req.file) {
        try {
            const compressedPath = `uploads/comp-${req.file.filename}`;
            await sharp(req.file.path).resize(800).jpeg({ quality: 60 }).toFile(compressedPath);
            finalPath = compressedPath;

            fs.unlink(req.file.path, (err) => {
                if (err) console.error('[FS WARN] Could not delete temp file:', err.message);
            });
        } catch (e) {
            console.error('[PROCESS WARN] Sharp compression failed, using original file:', e.message);
        }
    }

    // Continue with DB inspect regardless of compression success
    db.get('SELECT id FROM users WHERE username = ?', [username], (err, user) => {
        if (err) {
            console.error('[DB ERROR] User lookup failed:', err);
            return res.status(500).json({ error: 'Database error (lookup)' });
        }
        if (!user) return res.status(404).json({ error: 'User not found' });

        if (!requiresProof) {
            // Auto-Approve Logic
            db.get('SELECT reward_coins FROM available_tasks WHERE id = ?', [taskId], (err, row) => {
                if (err || !row) return res.status(500).json({ error: 'Could not fetch task reward' });
                const coins = row.reward_coins;

                db.run(`INSERT INTO tasks (user_id, available_task_id, task_type, status, reward) VALUES (?, ?, 'dynamic', 'approved', ?)`,
                    [user.id, taskId, coins], (err) => {
                        if (err) return res.status(500).json({ error: 'Mission synchronization failed (auto-save)' });

                            db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', [coins, coins / 10, user.id], () => {
                            // Credit referral bonus (one-time 15 PKR) and 5% commission on this task
                            db.get('SELECT referred_by FROM users WHERE id = ?', [user.id], (err, referredUser) => {
                                if (referredUser && referredUser.referred_by) {
                                    db.get('SELECT id, username, fullname, referral_code FROM users WHERE referral_code = ?', [referredUser.referred_by], (err, referrer) => {
                                        if (referrer && !err) {
                                            // Check if this is the first task (give 15 PKR bonus once)
                                            db.get('SELECT id FROM referred_users WHERE referrer_id = ? AND referred_username = ? AND bonus_credited = 1', 
                                                [referrer.id, user.username], (err, existingBonus) => {
                                                if (!existingBonus) {
                                                    const bonusAmount = 15;
                                                    db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'bonus', 'pending', 0)`,
                                                        [referrer.id, user.id, bonusAmount], (err) => {
                                                            db.run(`INSERT INTO referred_users (referrer_id, referred_id, referrer_username, referred_username, referrer_fullname, referred_fullname, bonus_credited) VALUES (?, ?, ?, ?, ?, ?, 1)`,
                                                                [referrer.id, user.id, referrer.username, user.username, referrer.fullname, user.fullname], (err) => {});
                                                        });
                                                }
                                                
                                                // Give 5% commission on this task
                                                const commissionAmount = Math.floor(coins * 0.05);
                                                if (commissionAmount > 0) {
                                                    db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'task_commission', 'pending', 0)`,
                                                        [referrer.id, user.id, commissionAmount], (err) => {
                                                            db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', 
                                                                [commissionAmount, commissionAmount / 10, referrer.id], (err) => {});
                                                        });
                                                }
                                            });
                                        }
                                    });
                                }
                            });

                            res.json({ success: true, message: `Reward of ${coins} Coins Claimed!`, autoApproved: true, coins });
                        });
                    });
            });
        } else {
            // Manual Verification Logic
            db.run(`INSERT INTO tasks (user_id, available_task_id, task_type, screenshot_path) VALUES (?, ?, 'dynamic', ?)`,
                [user.id, taskId, finalPath], (err) => {
                    if (err) {
                        console.error('[DB ERROR] Insert failed:', err);
                        return res.status(500).json({ error: 'Mission synchronization failed (save)' });
                    }
                    res.json({ success: true, message: 'Log Synchronized! Pending verification.' });
                });
        }
    });
});

// User History API
apiRouter.get('/tasks/history', (req, res) => {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Username required' });

    db.get('SELECT id FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });

        const sql = `
            SELECT t.id, t.status, t.reward, t.created_at, a.title, a.reward_coins, a.category 
            FROM tasks t 
            JOIN available_tasks a ON t.available_task_id = a.id 
            WHERE t.user_id = ? 
            ORDER BY t.created_at DESC
        `;
        db.all(sql, [user.id], (err, rows) => {
            if (err) return res.status(500).json({ error: 'Could not fetch history' });
            res.json(rows || []);
        });
    });
});

// Spin Wheel API
apiRouter.post('/spin', (req, res) => {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: 'Username required' });

    db.get('SELECT id, spins_remaining, last_spin_date FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });

        const today = new Date().toISOString().split('T')[0];
        let spins = user.spins_remaining;

        // Reset spins if it is a new day
        if (user.last_spin_date !== today) {
            spins = 5;
        }

        if (spins <= 0) {
            return res.status(400).json({ error: 'No spins remaining for today! Come back tomorrow.' });
        }

        spins -= 1; // Deduct one spin

        // Weighted Randomizer (1, 1.5, 3, 5, 10, 50, 150, 0 for Try Again)
        // High chance: 1, 1.5, 3, 0 (Try Again)
        // Med chance: 5, 10
        // Low chance: 50, 150
        const rand = Math.random() * 100;
        let reward = 0;
        let prizeLabel = "Try Again";

        if (rand < 20) { reward = 0; prizeLabel = "Try Again"; }
        else if (rand < 40) { reward = 1; prizeLabel = "1 PKR"; }
        else if (rand < 60) { reward = 1.5; prizeLabel = "1.5 PKR"; }
        else if (rand < 80) { reward = 3; prizeLabel = "3 PKR"; }
        else if (rand < 90) { reward = 5; prizeLabel = "5 PKR"; }
        else if (rand < 97) { reward = 10; prizeLabel = "10 PKR"; }
        else if (rand < 99.5) { reward = 50; prizeLabel = "50 PKR"; }
        else { reward = 150; prizeLabel = "150 PKR"; }

        // Update DB
        db.run('UPDATE users SET spins_remaining = ?, last_spin_date = ?, points = points + ?, balance = balance + ? WHERE id = ?',
            [spins, today, reward, reward, user.id], (err) => {
                if (err) return res.status(500).json({ error: 'Failed to save spin result' });
                res.json({ success: true, prize: reward, prizeLabel, spinsRemaining: spins });
            });
    });
});

// Daily Claim API
apiRouter.post('/daily-claim', (req, res) => {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: 'Username required' });

    db.get('SELECT id, last_claim_date, consecutive_claims FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });

        const now = new Date();
        const todayStr = now.toISOString().split('T')[0];

        if (user.last_claim_date === todayStr) {
            return res.status(400).json({ error: 'You have already claimed today!' });
        }

        const yesterday = new Date(now);
        yesterday.setDate(yesterday.getDate() - 1);
        const yesterdayStr = yesterday.toISOString().split('T')[0];

        let streak = user.consecutive_claims || 0;

        // If claimed yesterday, increment streak, else reset to 1
        if (user.last_claim_date === yesterdayStr) {
            streak += 1;
        } else {
            streak = 1;
        }

        let reward = 5; // Default 5 PKR daily

        if (streak === 7) {
            reward = 25; // 25 PKR on day 7
            streak = 0;  // Reset after completing 7 day streak
        }

        db.run('UPDATE users SET last_claim_date = ?, consecutive_claims = ?, points = points + ?, balance = balance + ? WHERE id = ?',
            [todayStr, streak, reward, reward, user.id], (err) => {
                if (err) return res.status(500).json({ error: 'Failed to claim daily reward' });
                res.json({ success: true, reward, consecutiveClaims: streak });
            });
    });
});

// Withdraw API
apiRouter.post('/withdraw', (req, res) => {
    const { username, amount, paymentMethod, accountTitle, accountNumber, locationData } = req.body;
    if (!username || !amount || !paymentMethod || !accountTitle || !accountNumber || !locationData) {
        return res.status(400).json({ error: 'All fields are required including location.' });
    }

    const amt = parseFloat(amount);
    if (isNaN(amt) || amt < 200 || amt > 10000) {
        return res.status(400).json({ error: 'Amount must be between 200 and 10,000 PKR.' });
    }

    // Time restriction: Sunday only, 9 AM to 12 PM
    const now = new Date();
    const day = now.getDay(); // 0 = Sunday
    const hour = now.getHours();
    if (day !== 0 || hour < 9 || hour >= 12) {
        return res.status(400).json({ error: 'Withdrawals are only available on Sundays between 9:00 AM and 12:00 PM.' });
    }

    db.get('SELECT id, points FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });

        if (user.points < amt) {
            return res.status(400).json({ error: `Insufficient balance. You have ${user.points} PKR.` });
        }

        // Deduct points and create withdrawal record
        db.run('UPDATE users SET points = points - ?, balance = balance - ? WHERE id = ?', [amt, amt, user.id], (err) => {
            if (err) return res.status(500).json({ error: 'Failed to deduct balance' });

            db.run(`INSERT INTO withdrawals (user_id, amount, payment_method, account_title, account_number, location_data) VALUES (?, ?, ?, ?, ?, ?)`,
                [user.id, amt, paymentMethod, accountTitle, accountNumber, locationData], (err) => {
                    if (err) return res.status(500).json({ error: 'Failed to create withdrawal request' });

                    // Credit 5% commission to referrer
                    db.get('SELECT referred_by FROM users WHERE id = ?', [user.id], (err, referredUser) => {
                        if (referredUser && referredUser.referred_by) {
                            db.get('SELECT id FROM users WHERE referral_code = ?', [referredUser.referred_by], (err, referrer) => {
                                if (referrer && !err) {
                                    const commissionAmount = Math.floor(amt * 0.05);
                                    if (commissionAmount > 0) {
                                        db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'commission', 'credited', 1)`,
                                            [referrer.id, user.id, commissionAmount], (err) => {
                                                // Credit directly to referrer's balance
                                                db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', 
                                                    [commissionAmount, commissionAmount, referrer.id], (err) => {});
                                            });
                                    }
                                }
                            });
                        }
                    });

                    res.json({ success: true, message: 'Withdrawal request submitted! 5% commission credited to your referrer.', withdrawalId: this.lastID });
                });
        });
    });
});

// Withdrawal History API
apiRouter.get('/withdrawals/history', (req, res) => {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Username required' });

    db.get('SELECT id FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });

        db.all('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC', [user.id], (err, rows) => {
            if (err) return res.status(500).json({ error: 'Could not fetch withdrawal history' });
            res.json(rows || []);
        });
    });
});

// Admin: Get Pending Withdrawals
apiRouter.get('/admin/withdrawals', (req, res) => {
    const sql = `SELECT w.*, u.username, u.fullname FROM withdrawals w JOIN users u ON w.user_id = u.id ORDER BY w.created_at DESC`;
    db.all(sql, (err, rows) => {
        if (err) return res.status(500).json({ error: 'Could not fetch withdrawals' });
        res.json(rows || []);
    });
});

// Admin: Approve/Reject Withdrawal
apiRouter.post('/admin/withdrawals/status', (req, res) => {
    const { withdrawalId, status } = req.body;
    if (!withdrawalId || !status) return res.status(400).json({ error: 'Missing withdrawalId or status' });

    if (status === 'rejected') {
        // Refund the user
        db.get('SELECT user_id, amount FROM withdrawals WHERE id = ?', [withdrawalId], (err, w) => {
            if (err || !w) return res.status(404).json({ error: 'Withdrawal not found' });

            db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', [w.amount, w.amount, w.user_id], (err) => {
                if (err) return res.status(500).json({ error: 'Failed to refund user' });

                db.run('UPDATE withdrawals SET status = ? WHERE id = ?', [status, withdrawalId], (err) => {
                    if (err) return res.status(500).json({ error: 'Failed to update withdrawal status' });
                    res.json({ success: true, message: 'Withdrawal rejected and amount refunded.' });
                });
            });
        });
    } else {
        db.run('UPDATE withdrawals SET status = ? WHERE id = ?', [status, withdrawalId], (err) => {
            if (err) return res.status(500).json({ error: 'Failed to update withdrawal status' });
            res.json({ success: true, message: `Withdrawal ${status}.` });
        });
    }
});

// Admin APIs
apiRouter.post('/admin/tasks/add', (req, res) => {
    const { category, title, reward_coins, instruction, link, requires_proof } = req.body;
    const requiresProofInt = (requires_proof === false || requires_proof === 'false' || requires_proof === 0) ? 0 : 1;

    db.run(`INSERT INTO available_tasks (category, title, reward_coins, instruction, link, requires_proof) VALUES (?, ?, ?, ?, ?, ?)`,
        [category, title, parseInt(reward_coins) || 0, instruction, link, requiresProofInt], function (err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true, taskId: this.lastID });
        });
});

apiRouter.get('/admin/tasks/available', (req, res) => {
    db.all('SELECT * FROM available_tasks ORDER BY id DESC', (err, rows) => res.json(rows || []));
});

apiRouter.get('/admin/users', (req, res) => {
    db.all('SELECT * FROM users ORDER BY id DESC', (err, rows) => res.json(rows || []));
});

apiRouter.get('/admin/submissions/pending', (req, res) => {
    const sql = `SELECT t.*, u.username, a.title as task_title, a.reward_coins FROM tasks t JOIN users u ON t.user_id = u.id LEFT JOIN available_tasks a ON t.available_task_id = a.id WHERE t.status = 'pending'`;
    db.all(sql, (err, rows) => res.json(rows || []));
});

apiRouter.post('/admin/submissions/verify', (req, res) => {
    const { submissionId, status, rewardCoins } = req.body;
    const coins = parseInt(rewardCoins) || 0;
    db.run('UPDATE tasks SET status = ? WHERE id = ?', [status, submissionId], (err) => {
        if (status === 'approved') {
            db.get('SELECT user_id, available_task_id FROM tasks WHERE id = ?', [submissionId], (err, sub) => {
                if (sub) {
                    db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', [coins, coins / 10, sub.user_id], () => {
                        // Credit referral bonus (one-time 15 PKR) and 5% commission on this task
                        db.get('SELECT username, referred_by FROM users WHERE id = ?', [sub.user_id], (err, referredUser) => {
                            if (referredUser && referredUser.referred_by) {
                                db.get('SELECT id, username, fullname, referral_code FROM users WHERE referral_code = ?', [referredUser.referred_by], (err, referrer) => {
                                    if (referrer && !err) {
                                        // Check if this is the first task (give 15 PKR bonus once)
                                        db.get('SELECT id FROM referred_users WHERE referrer_id = ? AND referred_username = ? AND bonus_credited = 1', 
                                            [referrer.id, referredUser.username], (err, existingBonus) => {
                                            if (!existingBonus) {
                                                const bonusAmount = 15;
                                                db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'bonus', 'pending', 0)`,
                                                    [referrer.id, sub.user_id, bonusAmount], (err) => {
                                                        db.run(`INSERT INTO referred_users (referrer_id, referred_id, referrer_username, referred_username, referrer_fullname, referred_fullname, bonus_credited) VALUES (?, ?, ?, ?, ?, ?, 1)`,
                                                            [referrer.id, sub.user_id, referrer.username, referredUser.username, referrer.fullname, referredUser.fullname], (err) => {});
                                                    });
                                            }
                                            
                                            // Give 5% commission on this task
                                            const commissionAmount = Math.floor(coins * 0.05);
                                            if (commissionAmount > 0) {
                                                db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'task_commission', 'pending', 0)`,
                                                    [referrer.id, sub.user_id, commissionAmount], (err) => {
                                                        db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', 
                                                            [commissionAmount, commissionAmount / 10, referrer.id], (err) => {});
                                                    });
                                            }
                                        });
                                    }
                                });
                            }
                        });
                        res.json({ success: true });
                    });
                } else { res.status(404).json({ error: 'Not found' }); }
            });
        } else {
            res.json({ success: true });
        }
    });
});

// Get Referred Users List
apiRouter.get('/referrals/list', (req, res) => {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Username required' });

    db.get('SELECT id FROM users WHERE username = ?', [username], (err, user) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (!user) return res.status(404).json({ error: 'User not found' });

        const sql = `
            SELECT ru.*, u.points as referred_points
            FROM referred_users ru 
            JOIN users u ON ru.referred_id = u.id
            WHERE ru.referrer_id = ?
            ORDER BY ru.created_at DESC
        `;
        db.all(sql, [user.id], (err, rows) => {
            if (err) return res.status(500).json({ error: 'Could not fetch referrals' });
            res.json({ success: true, data: rows || [] });
        });
    });
});

// Get Referral Earnings
apiRouter.get('/referrals/earnings', (req, res) => {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Username required' });

    db.get('SELECT id FROM users WHERE username = ?', [username], (err, user) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (!user) return res.status(404).json({ error: 'User not found' });

        // Get all referral earnings
        db.all('SELECT * FROM referral_earnings WHERE referrer_id = ?', [user.id], (err, allEarnings) => {
            if (err) return res.status(500).json({ error: 'Error fetching earnings' });
            
            // Separate pending and credited
            const pending = (allEarnings || []).filter(e => e.status === 'pending' && e.from_withdrawal === 0);
            const credited = (allEarnings || []).filter(e => e.status === 'credited' || e.from_withdrawal === 1);
            
            const pendingTotal = pending.reduce((sum, item) => sum + (item.amount || 0), 0);
            const creditedTotal = credited.reduce((sum, item) => sum + (item.amount || 0), 0);
            
            res.json({
                success: true,
                pending: pending || [],
                pendingTotal,
                credited: credited || [],
                creditedTotal,
                totalEarnings: pendingTotal + creditedTotal
            });
        });
    });
});

// Process referral bonus when referred user completes a task (Auto-approve task)
apiRouter.post('/referrals/credit-bonus', (req, res) => {
    const { referredUsername } = req.body;
    if (!referredUsername) return res.status(400).json({ error: 'Referred username required' });

    // Find the referrer
    db.get('SELECT referred_by FROM users WHERE username = ?', [referredUsername], (err, user) => {
        if (err || !user || !user.referred_by) return res.json({ success: true, message: 'No referrer found' });

        db.get('SELECT id, username, fullname FROM users WHERE referral_code = ?', [user.referred_by], (err, referrer) => {
            if (err || !referrer) return res.json({ success: true, message: 'Referrer not found' });

            // Check if bonus already credited
            db.get('SELECT id FROM referred_users WHERE referrer_id = ? AND referred_username = ? AND bonus_credited = 1', 
                [referrer.id, referredUsername], (err, existing) => {
                if (existing) return res.json({ success: true, message: 'Bonus already credited' });

                // Credit 15 PKR bonus
                const bonusAmount = 15;
                
                // Add pending referral earning
                db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'bonus', 'pending', 0)`,
                    [referrer.id, user.id, bonusAmount], (err) => {
                        if (err) console.error('[REFERRAL ERROR] Bonus insert failed:', err);

                        // Mark bonus as credited in referred_users
                        db.run(`INSERT INTO referred_users (referrer_id, referred_id, referrer_username, referred_username, referrer_fullname, referred_fullname, bonus_credited) VALUES (?, ?, ?, ?, ?, ?, 1)`,
                            [referrer.id, user.id, referrer.username, referredUsername, referrer.fullname, user.fullname], (err) => {
                                if (err) console.error('[REFERRAL ERROR] Referred user insert failed:', err);
                            });
                    });

                res.json({ success: true, message: 'Referral bonus credited', amount: bonusAmount });
            });
        });
    });
});

// Process 5% commission when referred user withdraws
apiRouter.post('/referrals/credit-commission', (req, res) => {
    const { referredUsername, withdrawalAmount } = req.body;
    if (!referredUsername || !withdrawalAmount) return res.status(400).json({ error: 'Required fields missing' });

    // Find the referrer
    db.get('SELECT referred_by FROM users WHERE username = ?', [referredUsername], (err, user) => {
        if (err || !user || !user.referred_by) return res.json({ success: true, message: 'No referrer found' });

        db.get('SELECT id FROM users WHERE referral_code = ?', [user.referred_by], (err, referrer) => {
            if (err || !referrer) return res.json({ success: true, message: 'Referrer not found' });

            // Calculate 5% commission
            const commissionAmount = Math.floor(withdrawalAmount * 0.05);
            if (commissionAmount <= 0) return res.json({ success: true, message: 'No commission to credit' });

            // Add commission as credited (directly to user balance)
            db.run(`INSERT INTO referral_earnings (referrer_id, referred_id, amount, type, status, from_withdrawal) VALUES (?, ?, ?, 'commission', 'credited', 1)`,
                [referrer.id, user.id, commissionAmount], (err) => {
                    if (err) {
                        console.error('[REFERRAL ERROR] Commission insert failed:', err);
                        return res.status(500).json({ error: 'Failed to credit commission' });
                    }

                    // Credit directly to referrer's balance
                    db.run('UPDATE users SET points = points + ?, balance = balance + ? WHERE id = ?', 
                        [commissionAmount, commissionAmount, referrer.id], (err) => {
                            if (err) console.error('[REFERRAL ERROR] Balance update failed:', err);
                        });
                });

            res.json({ success: true, message: '5% commission credited', amount: commissionAmount });
        });
    });
});

// API Catch-all (Correct middleware syntax for Express 5)
apiRouter.use((req, res) => {
    res.status(404).json({ success: false, error: `API route not found: ${req.method} ${req.url}` });
});

// 4. MOUNT ROUTER
app.use('/api', apiRouter);

// 5. STATIC FILES
app.use(express.static(path.join(__dirname)));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/', (req, res) => res.redirect('/auth.html'));

// 6. START SERVER
app.listen(PORT, () => {
    console.log("========================================");
    console.log(`SERVER VERSION: 2.0.2-final`);
    console.log(`RUNNING AT: http://localhost:${PORT}`);
    console.log("========================================");
}).on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`CRITICAL ERROR: Port ${PORT} is already in use by another program.`);
        console.error("Please close all Command Prompt windows and try again.");
    } else {
        console.error("STARTUP ERROR:", err);
    }
});
