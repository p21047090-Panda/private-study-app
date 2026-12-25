
import { useState, useEffect } from "react";
import {
  LockKeyhole,
  BookOpen,
  Eye,
  EyeOff,
  LogOut
} from "lucide-react";

import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "firebase/auth";

import { auth } from "./firebase";
import Dashboard from "./Dashboard";
import "./App.css";

function App() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [user, setUser] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Check existing login
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setCheckingAuth(false);
    });

    return () => unsubscribe();
  }, []);

  // Login function
  async function handleLogin(e) {
    e.preventDefault();

    setError("");
    setLoading(true);

    try {
      await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );

      setPassword("");
    } catch (error) {
      console.error("Login error:", error);
      setError("Login failed. Please check your email and password.");
    } finally {
      setLoading(false);
    }
  }

  // Logout function
  async function handleLogout() {
    try {
      await signOut(auth);
      setEmail("");
      setPassword("");
      setError("");
    } catch (error) {
      console.error("Logout error:", error);
      setError("Unable to sign out. Please try again.");
    }
  }

  // Loading screen
  if (checkingAuth) {
    return (
      <div className="login-page">
        Checking login...
      </div>
    );
  }

  // Welcome screen
// Dashboard screen
if (user) {
  return (
    <Dashboard
      user={user}
      onLogout={handleLogout}
    />
  );
}

  // Login screen
  return (
    <div className="login-page">
      <div className="login-card">

        <div className="logo">
          <BookOpen size={30} />
        </div>

        <h1>Private Study Space</h1>

        <p className="subtitle">
          Your private world of learning and communication.
        </p>

        <form onSubmit={handleLogin}>

          <label>Email Address</label>

          <input
            type="email"
            placeholder="Enter your email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label>Password</label>

          <div className="password-box">
            <input
              type={showPassword ? "text" : "password"}
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            <button
              type="button"
              className="eye-button"
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? (
                <EyeOff size={20} />
              ) : (
                <Eye size={20} />
              )}
            </button>
          </div>

          {error && (
            <p className="error-message">{error}</p>
          )}

          <button
            type="submit"
            className="login-button"
            disabled={loading}
          >
            <LockKeyhole size={18} />
            {loading ? "Signing in..." : "Sign In"}
          </button>

        </form>

        <p className="private-note">
          <LockKeyhole size={14} />
          Private Study Space
        </p>

      </div>
    </div>
  );
}

export default App;
