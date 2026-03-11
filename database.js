const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(__dirname, 'users.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
    // Users table with indexes for fast lookup (millions of users)
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fullname TEXT NOT NULL,
        username TEXT UNIQUE NOT NULL,
        phone TEXT,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        referral_code TEXT UNIQUE NOT NULL,
        referred_by TEXT,
        balance REAL DEFAULT 0,
        points INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`);
    // Ensure columns exist for older databases
    db.run("ALTER TABLE users ADD COLUMN balance REAL DEFAULT 0.0", () => { });
    db.run("ALTER TABLE users ADD COLUMN points INTEGER DEFAULT 0", () => { });
    db.run("ALTER TABLE users ADD COLUMN last_spin_date TEXT", () => { });
    db.run("ALTER TABLE users ADD COLUMN spins_remaining INTEGER DEFAULT 5", () => { });
    db.run("ALTER TABLE users ADD COLUMN last_claim_date TEXT", () => { });
    db.run("ALTER TABLE users ADD COLUMN consecutive_claims INTEGER DEFAULT 0", () => { });
    db.run(`CREATE INDEX IF NOT EXISTS idx_users_referral ON users(referral_code)`);

    // Available Tasks (Created by Admin)
    db.run(`CREATE TABLE IF NOT EXISTS available_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        reward_coins INTEGER DEFAULT 0,
        instruction TEXT,
        link TEXT,
        requires_proof INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Ensure requires_proof column exists if table was already created
    db.run("ALTER TABLE available_tasks ADD COLUMN requires_proof INTEGER DEFAULT 1", () => { });

    // Tasks (User Submissions)
    db.run(`CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        available_task_id INTEGER,
        task_type TEXT, -- For backward compatibility
        screenshot_path TEXT,
        status TEXT DEFAULT 'pending',
        reward REAL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (available_task_id) REFERENCES available_tasks(id)
    )`);

    // Ensure available_task_id column exists if table was already created
    db.run("ALTER TABLE tasks ADD COLUMN available_task_id INTEGER", () => { });

    // Create withdrawals table
    db.run(`
        CREATE TABLE IF NOT EXISTS withdrawals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            amount INTEGER,
            payment_method TEXT,
            account_title TEXT,
            account_number TEXT,
            location_data TEXT,
            status TEXT DEFAULT 'pending',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    `);

    // Create referral_earnings table
    db.run(`
        CREATE TABLE IF NOT EXISTS referral_earnings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            referrer_id INTEGER,
            referred_id INTEGER,
            amount REAL,
            type TEXT,
            status TEXT DEFAULT 'pending',
            from_withdrawal INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (referrer_id) REFERENCES users(id),
            FOREIGN KEY (referred_id) REFERENCES users(id)
        )
    `);

    // Ensure status column exists for older databases
    db.run("ALTER TABLE referral_earnings ADD COLUMN status TEXT DEFAULT 'pending'", () => { });
    db.run("ALTER TABLE referral_earnings ADD COLUMN from_withdrawal INTEGER DEFAULT 0", () => { });

    // Create table for tracking referred users
    db.run(`
        CREATE TABLE IF NOT EXISTS referred_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            referrer_id INTEGER,
            referred_id INTEGER,
            referrer_username TEXT,
            referred_username TEXT,
            referrer_fullname TEXT,
            referred_fullname TEXT,
            bonus_credited INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (referrer_id) REFERENCES users(id),
            FOREIGN KEY (referred_id) REFERENCES users(id)
        )
    `);

    // Add new columns if missing (migration logic)
    db.run("ALTER TABLE users ADD COLUMN has_completed_first_task INTEGER DEFAULT 0", () => { });
    db.run("ALTER TABLE users ADD COLUMN referral_earnings REAL DEFAULT 0", () => { });
    db.run("ALTER TABLE users ADD COLUMN referred_by TEXT", () => { });
    db.run("ALTER TABLE users ADD COLUMN last_daily_claim DATETIME", () => { });
});

module.exports = db;
