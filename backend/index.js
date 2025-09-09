require("dotenv").config();

const express = require("express");
const mysql = require("mysql2");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware - Fix the order: CORS first, then JSON parsing
app.use(cors({
  origin: 'http://localhost:3000',
  credentials: true
}));

// Body parsing middleware - Add express.json() with proper configuration
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// MySQL Connection
const dbConfig = {
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "learning_app",
  authPlugins: {
    mysql_clear_password: () => () => Buffer.from('', 'utf-8')
  }
};

let db;

function handleDisconnect() {
  db = mysql.createConnection(dbConfig);
  
  db.connect((err) => {
    if (err) {
      console.error("❌ Database connection failed:", err.message);
      console.log("⏳ Retrying connection in 5 seconds...");
      setTimeout(handleDisconnect, 5000);
    } else {
      console.log("✅ Connected to MySQL database");
    }
  });
  
  db.on('error', (err) => {
    console.error('Database error:', err);
    if (err.code === 'PROTOCOL_CONNECTION_LOST') {
      handleDisconnect();
    } else {
      throw err;
    }
  });
}

// Start the connection
handleDisconnect();

// Middleware to verify JWT token
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    return res.status(401).json({ message: 'Access token required' });
  }

  jwt.verify(token, process.env.JWT_SECRET || 'changeme', (err, user) => {
    if (err) {
      return res.status(403).json({ message: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

// ✅ Fetch Lessons
app.get("/api/lessons", (req, res) => {
  db.query("SELECT * FROM lessons", (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

// ✅ Fetch Quizzes
app.get("/api/quizzes", (req, res) => {
  db.query("SELECT * FROM quizzes", (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

// ✅ Fetch Progress (protected route)
app.get("/api/progress/:userId", authenticateToken, (req, res) => {
  const { userId } = req.params;
  
  // Check if user is accessing their own progress or is a teacher
  if (req.user.id !== parseInt(userId) && req.user.role !== 'teacher') {
    return res.status(403).json({ message: 'Access denied' });
  }
  
  db.query(
    `SELECT l.title, p.completed, p.score 
     FROM progress p 
     JOIN lessons l ON p.lesson_id = l.id 
     WHERE p.user_id = ?`,
    [userId],
    (err, result) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(result);
    }
  );
});

// ✅ Add a new lesson (protected - teachers only)
app.post("/api/lessons", authenticateToken, (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ message: 'Only teachers can add lessons' });
  }
  
  const { title, description, media_url } = req.body;
  db.query(
    "INSERT INTO lessons (title, description, media_url) VALUES (?, ?, ?)",
    [title, description, media_url],
    (err, result) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: result.insertId, title, description, media_url });
    }
  );
});

// ✅ Add a new quiz (protected - teachers only)
app.post("/api/quizzes", authenticateToken, (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ message: 'Only teachers can add quizzes' });
  }
  
  const { lesson_id, question, options, correct_answer } = req.body;
  db.query(
    "INSERT INTO quizzes (lesson_id, question, options, correct_answer) VALUES (?, ?, ?, ?)",
    [lesson_id, question, JSON.stringify(options), correct_answer],
    (err, result) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: result.insertId, lesson_id, question, options, correct_answer });
    }
  );
});

// ✅ Register New User - FIXED with proper error handling
app.post("/api/register", async (req, res) => {
  try {
    // Check if req.body exists
    if (!req.body) {
      return res.status(400).json({ 
        success: false, 
        message: 'Request body is missing' 
      });
    }

    const { name, email, password, role } = req.body;

    // Input validation
    if (!name || !email || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'All fields are required' 
      });
    }

    if (password.length < 6) {
      return res.status(400).json({ 
        success: false, 
        message: 'Password must be at least 6 characters long' 
      });
    }

    // Check if user already exists
    db.query(
      "SELECT * FROM users WHERE email = ?",
      [email],
      async (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        
        if (results.length > 0) {
          return res.status(409).json({ 
            success: false, 
            message: 'Email already exists' 
          });
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, 10);

        // Insert new user
        db.query(
          "INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)",
          [name, email, hashedPassword, role || 'student'],
          (err, results) => {
            if (err) return res.status(500).json({ error: err.message });
            
            // Create JWT token
            const token = jwt.sign(
              { id: results.insertId, email, role: role || 'student' },
              process.env.JWT_SECRET || 'changeme',
              { expiresIn: '24h' }
            );
            
            res.json({ 
              success: true,
              id: results.insertId, 
              name, 
              email, 
              role: role || 'student',
              token,
              message: 'User created successfully'
            });
          }
        );
      }
    );
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Internal server error' 
    });
  }
});

// ✅ Login - FIXED with proper error handling
app.post("/api/login", (req, res) => {
  try {
    // Check if req.body exists
    if (!req.body) {
      return res.status(400).json({ message: "Request body is missing" });
    }

    const { email, password } = req.body;

    // Input validation
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    db.query(
      "SELECT * FROM users WHERE email = ?",
      [email],
      async (err, results) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ message: "Internal server error" });
        }
        
        if (results.length === 0) {
          return res.status(401).json({ message: "Invalid email or password" });
        }
        
        const user = results[0];
        
        // Compare hashed password
        const isPasswordValid = await bcrypt.compare(password, user.password);
        
        if (!isPasswordValid) {
          return res.status(401).json({ message: "Invalid email or password" });
        }
        
        // Create JWT token
        const token = jwt.sign(
          { 
            id: user.id, 
            email: user.email, 
            role: user.role 
          },
          process.env.JWT_SECRET || 'changeme',
          { expiresIn: '24h' }
        );
        
        res.json({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          token
        });
      }
    );
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// ✅ Update progress (protected route)
app.post('/api/progress', authenticateToken, (req, res) => {
  const { user_id, lesson_id, completed, score } = req.body;
  
  // Check if user is updating their own progress
  if (req.user.id !== parseInt(user_id) && req.user.role !== 'teacher') {
    return res.status(403).json({ message: 'Access denied' });
  }
  
  db.query(
    'INSERT INTO progress (user_id, lesson_id, completed, score) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE completed = ?, score = ?',
    [user_id, lesson_id, completed, score, completed, score],
    (err, result) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Progress updated successfully' });
    }
  );
});

// ✅ Get user profile (protected route)
app.get('/api/profile', authenticateToken, (req, res) => {
  db.query(
    'SELECT id, name, email, role, created_at FROM users WHERE id = ?',
    [req.user.id],
    (err, results) => {
      if (err) return res.status(500).json({ error: err.message });
      if (results.length === 0) {
        return res.status(404).json({ message: 'User not found' });
      }
      res.json(results[0]);
    }
  );
});

// Default route
app.get("/", (req, res) => {
  res.send("Learning App Backend is running 🚀");
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ message: 'Something went wrong!' });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

// Start server
app.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
});