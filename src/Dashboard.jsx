
import { useState, useEffect } from "react";

import {
  LayoutDashboard,
  MessageCircle,
  Link,
  FileText,
  FolderOpen,
  User,
  LogOut,
  GraduationCap
} from "lucide-react";

import Chat from "./Chat";
import UsefulLinks from "./UsefulLinks";
import FileSharing from "./FileSharing";
import ExamMarks from "./ExamMarks";
import { getUserName } from "./userProfiles";
import "./Dashboard.css";

function Dashboard({ user, onLogout }) {

  const [activePage, setActivePage] = useState(() => {
    const hash = window.location.hash;

    if (hash === "#private-chat") return "Chat";
    if (hash === "#useful-links") return "Links";
    if (hash === "#file-sharing") return "Material";
    if (hash === "#exam-marks") return "Exam & Marks";

    return "Dashboard";
  });

  useEffect(() => {
    let newHash = "#dashboard";

    if (activePage === "Chat") {
      newHash = "#private-chat";
    } else if (activePage === "Links") {
      newHash = "#useful-links";
    } else if (activePage === "Material") {
      newHash = "#file-sharing";
    } else if (activePage === "Exam & Marks") {
      newHash = "#exam-marks";
    }

    if (window.location.hash !== newHash) {
      window.history.replaceState(null, "", newHash);
    }
  }, [activePage]);

  const menuItems = [
    { name: "Dashboard", icon: LayoutDashboard },
    { name: "Chat", icon: MessageCircle },
    { name: "Links", icon: Link },
    { name: "Exam & Marks", icon: FileText },
    { name: "Material", icon: FolderOpen }
  ];

  if (activePage === "Chat") {
    return (
      <Chat
        user={user}
        onBack={() => setActivePage("Dashboard")}
      />
    );
  }

  if (activePage === "Links") {
    return (
      <UsefulLinks
        user={user}
        onBack={() => setActivePage("Dashboard")}
      />
    );
  }

  if (activePage === "Material") {
    return (
      <FileSharing
        user={user}
        onBack={() => setActivePage("Dashboard")}
      />
    );
  }

  if (activePage === "Exam & Marks") {
    return (
      <ExamMarks
        user={user}
        onBack={() => setActivePage("Dashboard")}
      />
    );
  }

  return (
    <div className="dashboard">

      <aside className="sidebar">

        <div className="sidebar-logo">
          <div className="sidebar-logo-icon">
            <GraduationCap size={25} />
          </div>

          <div>
            <h2>Study Space</h2>
          </div>
        </div>

        <nav className="sidebar-menu">
          {menuItems.map((item) => {
            const Icon = item.icon;

            return (
              <button
                key={item.name}
                className={`menu-item ${
                  activePage === item.name ? "active" : ""
                }`}
                type="button"
                onClick={() => setActivePage(item.name)}
              >
                <Icon size={19} />
                <span>{item.name}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">

          <div className="profile-box">
            <div className="profile-avatar">
              <User size={20} />
            </div>

            <div className="profile-info">
              <h4>My Account</h4>
              <p>{user?.email || "User"}</p>
            </div>
          </div>

          <button
            className="logout-button"
            onClick={onLogout}
          >
            <LogOut size={18} />
            Sign Out
          </button>

        </div>
      </aside>

      <main className="dashboard-main">

        <header className="dashboard-header">
          <div>
            <h1>{getUserName(user?.email)}</h1>
            <p>Welcome back! Here's your private study space.</p>
          </div>
        </header>

        <section className="dashboard-section">

          <div className="dashboard-cards">

            <div className="dashboard-card">
              <div className="card-icon green">
                <Link size={24} />
              </div>
              <h3>Links</h3>
              <p>Save important websites and playlists.</p>
              
            </div>

            <div className="dashboard-card">
              <div className="card-icon orange">
                <FileText size={24} />
              </div>
              <h3>Exam & Marks</h3>
              <p>Manage exam results and percentages.</p>
              
            </div>

            <div className="dashboard-card">
              <div className="card-icon pink">
                <FolderOpen size={24} />
              </div>
              <h3>Material</h3>
              <p>Share files with authorized members.</p>
              
            </div>

          </div>
        </section>

        <footer className="dashboard-footer">
          Private Study Space © 2026 | Made for Learning Together
        </footer>

      </main>
    </div>
  );
}

export default Dashboard;
