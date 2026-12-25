
import { useState, useEffect } from "react";

import {
  collection,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  doc,
  deleteDoc
} from "firebase/firestore";

import {
  Link as LinkIcon,
  Plus,
  Trash2,
  ExternalLink,
  PlayCircle,
  BookOpen,
  Globe,
  LoaderCircle
} from "lucide-react";

import { db } from "./firebase";
import { getUserName } from "./userProfiles";
import "./UsefulLinks.css";

function UsefulLinks({ user, onBack }) {
  const [links, setLinks] = useState([]);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState("Learning");
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const userName = getUserName(user?.email);

  useEffect(() => {
    const linksQuery = query(
      collection(db, "usefulLinks"),
      orderBy("createdAt", "desc")
    );

    const unsubscribe = onSnapshot(
      linksQuery,
      (snapshot) => {
        setLinks(
          snapshot.docs.map((item) => ({
            id: item.id,
            ...item.data()
          }))
        );
        setLoading(false);
        setError("");
      },
      (err) => {
        console.error("Useful links error:", err);
        setError("Unable to load links. Please check your access.");
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  async function handleAddLink(e) {
    e.preventDefault();

    if (!title.trim() || !url.trim() || !user?.uid) return;

    try {
      setAdding(true);
      setError("");
      setSuccess("");

      let finalUrl = url.trim();

      if (!/^https?:\/\//i.test(finalUrl)) {
        finalUrl = "https://" + finalUrl;
      }

      const parsedUrl = new URL(finalUrl);

      if (!["http:", "https:"].includes(parsedUrl.protocol)) {
        throw new Error("Please enter a valid website URL.");
      }

      await addDoc(collection(db, "usefulLinks"), {
        title: title.trim(),
        url: parsedUrl.href,
        category,
        addedByUid: user.uid,
        addedByName: userName,
        createdAt: serverTimestamp()
      });

      setTitle("");
      setUrl("");
      setCategory("Learning");
      setSuccess("Link added successfully!");
    } catch (err) {
      console.error("Add link error:", err);
      setError(
        err.message === "Please enter a valid website URL."
          ? err.message
          : "Could not add link. Please try again."
      );
    } finally {
      setAdding(false);
    }
  }

  async function handleDeleteLink(linkId) {
    if (!user?.uid || deletingId) return;

    const confirmed = window.confirm(
      "Are you sure you want to delete this link?"
    );

    if (!confirmed) return;

    try {
      setDeletingId(linkId);
      setError("");
      setSuccess("");

      await deleteDoc(doc(db, "usefulLinks", linkId));
      setSuccess("Link deleted successfully!");
    } catch (err) {
      console.error("Delete link error:", err);
      setError("Could not delete link. Please try again.");
    } finally {
      setDeletingId("");
    }
  }

  function getCategoryIcon(value) {
    if (value === "YouTube") return PlayCircle;
    if (value === "Notes") return BookOpen;
    return Globe;
  }

  function formatDate(timestamp) {
    if (!timestamp?.toDate) return "Just now";

    return timestamp.toDate().toLocaleDateString([], {
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  }

  return (
    <div className="useful-links-page">

      <header className="useful-links-header">

        <button
          className="useful-links-back"
          onClick={onBack}
          type="button"
        >
          ← Back to Dashboard
        </button>

        <div className="useful-links-heading">
          <div className="useful-links-main-icon">
            <LinkIcon size={25} />
          </div>

          <div>
            <h1>Links</h1>
            <p>Save and share helpful learning resources.</p>
          </div>
        </div>

      </header>

      <main className="useful-links-content">

        <div className="useful-links-layout">

          {/* LEFT SIDE: ADD LINK FORM */}

          <section className="add-link-card">

            <div className="add-link-title">
              <Plus size={21} />
              <h2>Add a Link</h2>
            </div>

            <form onSubmit={handleAddLink}>

              <label>Link Title</label>
              <input
                type="text"
                placeholder="Example: Python Tutorial"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={100}
                required
              />

              <label>Website URL</label>
              <input
                type="text"
                placeholder="https://example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />

              <label>Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="Learning">Learning</option>
                <option value="OA">OA</option>
                <option value="Notes">Notes</option>
                <option value="Tools">Tools</option>
                <option value="Other">Other</option>
              </select>

              <button
                className="add-link-button"
                type="submit"
                disabled={adding}
              >
                {adding ? (
                  <>
                    <LoaderCircle size={18} />
                    Adding...
                  </>
                ) : (
                  <>
                    <Plus size={18} />
                    Add Link
                  </>
                )}
              </button>

            </form>

            {error && (
              <p className="useful-links-error">{error}</p>
            )}

            {success && (
              <p className="useful-links-success">{success}</p>
            )}

          </section>

          {/* RIGHT SIDE: SHARED LINKS */}

          <section className="shared-links-section">

            <div className="shared-links-heading">
              <div>
                <h2>Shared Resources</h2>
              </div>

              <span className="links-count">
                {links.length} Links
              </span>
            </div>

            {loading ? (
              <div className="links-loading">
                <LoaderCircle size={25} />
                <p>Loading useful links...</p>
              </div>
            ) : links.length === 0 ? (
              <div className="links-empty">
                <LinkIcon size={35} />
                <h3>No links added yet</h3>
                <p>
                  Be the first to share a useful learning resource!
                </p>
              </div>
            ) : (
              <div className="shared-links-grid">

                {links.map((item) => {
                  const CategoryIcon = getCategoryIcon(item.category);
                  const isOwner = item.addedByUid === user?.uid;

                  return (
                    <article
                      className="shared-link-card"
                      key={item.id}
                    >

                      <div className="shared-link-top">

                        <div className="shared-link-icon">
                          <CategoryIcon size={22} />
                        </div>

                        <span className="shared-link-category">
                          {item.category}
                        </span>

                        {isOwner && (
                          <button
                            type="button"
                            className="delete-link-button"
                            onClick={() => handleDeleteLink(item.id)}
                            disabled={deletingId === item.id}
                            title="Delete your link"
                          >
                            <Trash2 size={17} />
                          </button>
                        )}

                      </div>

                      <h3>{item.title}</h3>

                      <p className="shared-link-owner">
                        Added by {item.addedByName || "Unknown User"}
                      </p>

                      <p className="shared-link-date">
                        {formatDate(item.createdAt)}
                      </p>

                      <a
                        className="open-link-button"
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open Link
                        <ExternalLink size={16} />
                      </a>

                    </article>
                  );
                })}

              </div>
            )}

          </section>

        </div>

      </main>
    </div>
  );
}

export default UsefulLinks;
