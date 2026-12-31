
import { useState, useEffect } from "react";

import {
  collection,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  doc,
  updateDoc,
  deleteDoc
} from "firebase/firestore";

import {
  ArrowLeft,
  Plus,
  Pencil,
  Trash2,
  BookOpen,
  GraduationCap,
  X,
  Save
} from "lucide-react";

import { db } from "./firebase";
import { getUserName } from "./userProfiles";
import { isChatSyncRecord } from "./chatRealtimeSync";

import "./ExamMarks.css";

function ExamMarks({ user, onBack }) {
  const [marks, setMarks] = useState([]);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const [examName, setExamName] = useState("");
  const [marksObtained, setMarksObtained] = useState("");
  const [totalMarks, setTotalMarks] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const currentUserName = getUserName(user?.email);

  // Load everyone's marks from Firebase
  useEffect(() => {
    const marksQuery = query(
      collection(db, "examMarks"),
      orderBy("createdAt", "desc")
    );

    const unsubscribe = onSnapshot(
      marksQuery,
      (snapshot) => {
        const records = snapshot.docs
          .map((item) => ({
            id: item.id,
            ...item.data()
          }))
          .filter((record) => !isChatSyncRecord(record));

        setMarks(records);
        setLoading(false);
      },
      (error) => {
        console.error("Marks loading error:", error);
        setMessage("Unable to load marks. Please try again.");
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // Reset form
  function resetForm() {
    setExamName("");
    setMarksObtained("");
    setTotalMarks("");
    setEditingId(null);
    setShowForm(false);
  }

  // Add or update marks
  async function handleSubmit(event) {
    event.preventDefault();

    if (!examName.trim()) {
      setMessage("Please enter exam name.");
      return;
    }

    const obtained = Number(marksObtained);
    const total = Number(totalMarks);

    if (
      marksObtained === "" ||
      totalMarks === "" ||
      !Number.isFinite(obtained) ||
      !Number.isFinite(total) ||
      total <= 0 ||
      obtained < 0 ||
      obtained > total
    ) {
      setMessage("Please enter valid marks.");
      return;
    }

    setSaving(true);
    setMessage("");

    const record = {
      examName: examName.trim(),
      marksObtained: obtained,
      totalMarks: total,
      addedByUid: user.uid,
      addedByName: currentUserName
    };

    try {
      if (editingId) {
        await updateDoc(doc(db, "examMarks", editingId), record);
        setMessage("Marks updated successfully!");
      } else {
        await addDoc(collection(db, "examMarks"), {
          ...record,
          createdAt: serverTimestamp()
        });

        setMessage("Marks added successfully!");
      }

      resetForm();
    } catch (error) {
      console.error("Marks saving error:", error);
      setMessage(error.message || "Unable to save marks.");
    } finally {
      setSaving(false);
    }
  }

  // Edit your own marks
  function handleEdit(record) {
    if (record.addedByUid !== user.uid) return;

    setEditingId(record.id);
    setExamName(record.examName);
    setMarksObtained(String(record.marksObtained));
    setTotalMarks(String(record.totalMarks));

    setShowForm(true);
    setMessage("");

    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });
  }

  // Delete your own marks
  async function handleDelete(record) {
    if (record.addedByUid !== user.uid) return;

    const confirmDelete = window.confirm(
      "Are you sure you want to delete this marks record?"
    );

    if (!confirmDelete) return;

    try {
      await deleteDoc(doc(db, "examMarks", record.id));
      setMessage("Marks deleted successfully!");
    } catch (error) {
      console.error("Delete error:", error);
      setMessage(error.message || "Unable to delete marks.");
    }
  }

  // Calculate percentage
  function calculatePercentage(obtained, total) {
    if (!total) return "0.00";

    return ((obtained / total) * 100).toFixed(2);
  }

  return (
    <div className="exam-marks-page">

      <header className="exam-marks-header">

        <button
          className="exam-marks-back"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft size={18} />
          Back to Dashboard
        </button>

        <div className="exam-marks-heading">

          <div className="exam-marks-main-icon">
            <GraduationCap size={30} />
          </div>

          <div>
            <h1>Exam & Marks</h1>
            <p>
              Manage and view everyone's academic performance.
            </p>
          </div>

        </div>

      </header>

      <main className="exam-marks-content">

        {/* Summary */}
        <section className="marks-summary">

          <div className="marks-summary-card">
            <BookOpen size={25} />
            <div>
              <h3>Total Records</h3>
              <p>{marks.length}</p>
            </div>
          </div>

          <div className="marks-summary-card">
            <GraduationCap size={25} />
            <div>
              <h3>Contributors</h3>
              <p>
                {new Set(marks.map((item) => item.addedByUid)).size}
              </p>
            </div>
          </div>

        </section>

        {/* Add Marks Button */}
        {!showForm && (
          <button
            className="add-marks-button"
            onClick={() => {
              setMessage("");
              setShowForm(true);
            }}
            type="button"
          >
            <Plus size={19} />
            Add Marks
          </button>
        )}

        {/* Add / Edit Form */}
        {showForm && (
          <section className="marks-form-card">

            <div className="marks-form-heading">
              <h2>
                {editingId ? "Edit Marks" : "Add New Marks"}
              </h2>

              <button
                className="marks-close-button"
                onClick={resetForm}
                type="button"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit}>

              <div className="marks-form-grid">

                <div className="marks-form-group">
                  <label>Exam Name</label>

                  <input
                    type="text"
                    placeholder="Example: Mid Semester"
                    value={examName}
                    onChange={(e) => setExamName(e.target.value)}
                    maxLength={100}
                    required
                  />
                </div>

                <div className="marks-form-group">
                  <label>Marks Obtained</label>

                  <input
                    type="number"
                    placeholder="Enter obtained marks"
                    value={marksObtained}
                    onChange={(e) => setMarksObtained(e.target.value)}
                    min="0"
                    step="any"
                    required
                  />
                </div>

                <div className="marks-form-group">
                  <label>Total Marks</label>

                  <input
                    type="number"
                    placeholder="Enter total marks"
                    value={totalMarks}
                    onChange={(e) => setTotalMarks(e.target.value)}
                    min="0.01"
                    step="any"
                    required
                  />
                </div>

              </div>

              <button
                className="save-marks-button"
                type="submit"
                disabled={saving}
              >
                {saving ? (
                  "Saving..."
                ) : (
                  <>
                    <Save size={18} />
                    {editingId ? "Update Marks" : "Save Marks"}
                  </>
                )}
              </button>

            </form>

          </section>
        )}

        {message && (
          <p className="marks-message">{message}</p>
        )}

        {/* All Marks */}
        <section className="all-marks-section">

          {loading ? (
            <div className="marks-empty">
              Loading marks...
            </div>
          ) : marks.length === 0 ? (
            <div className="marks-empty">
              <GraduationCap size={42} />
              <h3>No marks added yet</h3>
              <p>Add your first exam record to get started.</p>
            </div>
          ) : (

            <div className="marks-table-wrapper">

              <table className="marks-table">

                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Exam</th>
                    <th>Marks</th>
                    <th>Percentage</th>
                    <th>Actions</th>
                  </tr>
                </thead>

                <tbody>

                  {marks.map((record) => {
                    const isOwner = record.addedByUid === user.uid;

                    return (
                      <tr key={record.id}>

                        <td>{record.addedByName}</td>

                        <td>{record.examName}</td>

                        <td>
                          {record.marksObtained} / {record.totalMarks}
                        </td>

                        <td>
                          <span className="marks-percentage">
                            {calculatePercentage(
                              record.marksObtained,
                              record.totalMarks
                            )}%
                          </span>
                        </td>

                        <td>
                          {isOwner ? (
                            <div className="marks-actions">

                              <button
                                onClick={() => handleEdit(record)}
                                title="Edit"
                                type="button"
                              >
                                <Pencil size={17} />
                              </button>

                              <button
                                onClick={() => handleDelete(record)}
                                title="Delete"
                                type="button"
                              >
                                <Trash2 size={17} />
                              </button>

                            </div>
                          ) : (
                            <span className="marks-readonly">
                              View only
                            </span>
                          )}
                        </td>

                      </tr>
                    );
                  })}

                </tbody>

              </table>

            </div>
          )}

        </section>

      </main>

    </div>
  );
}

export default ExamMarks;
