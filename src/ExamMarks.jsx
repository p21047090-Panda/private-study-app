
import { useState, useEffect, useRef } from "react";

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
  Save,
  Upload,
  FileText,
  CheckCircle,
  ExternalLink,
  Download,
  LoaderCircle
} from "lucide-react";

import { useGoogleLogin } from "@react-oauth/google";

import { db } from "./firebase";
import { getUserName } from "./userProfiles";

import "./ExamMarks.css";

const DRIVE_FOLDER_ID = import.meta.env.VITE_GOOGLE_DRIVE_FOLDER_ID;

function getStoredDriveToken() {
  const token = sessionStorage.getItem("exam_marks_gdrive_token");
  const expiry = Number(sessionStorage.getItem("exam_marks_gdrive_expiry") || 0);

  if (token && expiry > Date.now()) {
    return token;
  }

  sessionStorage.removeItem("exam_marks_gdrive_token");
  sessionStorage.removeItem("exam_marks_gdrive_expiry");
  return "";
}

function storeDriveToken(token, expiresInSeconds) {
  const expiresInMs = (Number(expiresInSeconds) || 3500) * 1000;

  sessionStorage.setItem("exam_marks_gdrive_token", token);
  sessionStorage.setItem(
    "exam_marks_gdrive_expiry",
    String(Date.now() + expiresInMs - 30000)
  );
}

function ExamMarks({ user, onBack }) {
  const [marks, setMarks] = useState([]);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const [examName, setExamName] = useState("");
  const [marksObtained, setMarksObtained] = useState("");
  const [totalMarks, setTotalMarks] = useState("");

  const [selectedPdf, setSelectedPdf] = useState(null);
  const [existingPdf, setExistingPdf] = useState(null);
  const [accessToken, setAccessToken] = useState(() => getStoredDriveToken());

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const fileInputRef = useRef(null);
  const pendingSavePayloadRef = useRef(null);

  const currentUserName = getUserName(user?.email);
  const googleConnected = Boolean(accessToken);

  const googleLogin = useGoogleLogin({
    scope: "https://www.googleapis.com/auth/drive",

    onSuccess: async (tokenResponse) => {
      const token = tokenResponse.access_token;

      storeDriveToken(token, tokenResponse.expires_in);
      setAccessToken(token);

      if (pendingSavePayloadRef.current) {
        const payload = pendingSavePayloadRef.current;
        pendingSavePayloadRef.current = null;
        await saveMarksRecord(payload, token);
      } else {
        setMessage("Google Drive connected! You can now save marks with PDF.");
      }
    },

    onError: () => {
      pendingSavePayloadRef.current = null;
      setSaving(false);
      setMessage("Google Drive connection failed. Please try again.");
    },

    onNonOAuthError: () => {
      pendingSavePayloadRef.current = null;
      setSaving(false);
      setMessage("Google sign-in popup was closed before connecting.");
    }
  });

  // Load everyone's marks from Firebase
  useEffect(() => {
    const marksQuery = query(
      collection(db, "examMarks"),
      orderBy("createdAt", "desc")
    );

    const unsubscribe = onSnapshot(
      marksQuery,
      (snapshot) => {
        const records = snapshot.docs.map((item) => ({
          id: item.id,
          ...item.data()
        }));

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
    setSelectedPdf(null);
    setExistingPdf(null);
    setEditingId(null);
    setShowForm(false);
    pendingSavePayloadRef.current = null;

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  // Select PDF file
  function handlePdfSelect(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      setMessage("Only PDF files are allowed.");
      event.target.value = "";
      return;
    }

    setSelectedPdf(file);
    setMessage("");
  }

  // Clear selected or existing PDF
  function handleRemovePdf() {
    if (selectedPdf) {
      setSelectedPdf(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    setExistingPdf(null);
  }

  // Upload PDF to Google Drive
  async function uploadPdfToDrive(file, token) {
    const metadata = {
      name: file.name,
      mimeType: "application/pdf",
      ...(DRIVE_FOLDER_ID ? { parents: [DRIVE_FOLDER_ID] } : {})
    };

    const formData = new FormData();

    formData.append(
      "metadata",
      new Blob([JSON.stringify(metadata)], {
        type: "application/json"
      })
    );

    formData.append("file", file);

    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,createdTime",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`
        },
        body: formData
      }
    );

    if (response.status === 401) {
      sessionStorage.removeItem("exam_marks_gdrive_token");
      sessionStorage.removeItem("exam_marks_gdrive_expiry");
      setAccessToken("");
      throw new Error(
        "Google Drive session expired. Please click Save Marks again to reconnect."
      );
    }

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error?.message || `PDF upload failed for ${file.name}`
      );
    }

    return {
      pdfFileId: data.id,
      pdfName: data.name || file.name,
      pdfUrl:
        data.webViewLink ||
        `https://drive.google.com/file/d/${data.id}/view`
    };
  }

  // Save marks (and upload PDF if selected)
  async function saveMarksRecord(payload, token) {
    setSaving(true);
    setMessage("");

    try {
      let pdfFields = {
        pdfFileId: null,
        pdfName: null,
        pdfUrl: null
      };

      if (payload.selectedPdf) {
        pdfFields = await uploadPdfToDrive(payload.selectedPdf, token);
      } else if (payload.existingPdf) {
        pdfFields = {
          pdfFileId: payload.existingPdf.fileId || null,
          pdfName: payload.existingPdf.name || "Exam PDF",
          pdfUrl: payload.existingPdf.url
        };
      }

      const record = {
        examName: payload.examName,
        marksObtained: payload.obtained,
        totalMarks: payload.total,
        addedByUid: user.uid,
        addedByName: currentUserName,
        ...pdfFields
      };

      if (payload.editingId) {
        await updateDoc(doc(db, "examMarks", payload.editingId), record);
        setMessage("Marks updated successfully!");
      } else {
        await addDoc(collection(db, "examMarks"), {
          ...record,
          createdAt: serverTimestamp()
        });

        setMessage(
          payload.selectedPdf
            ? "Marks and PDF uploaded successfully!"
            : "Marks added successfully!"
        );
      }

      resetForm();
    } catch (error) {
      console.error("Marks saving error:", error);
      setMessage(error.message || "Unable to save marks.");
    } finally {
      setSaving(false);
    }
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

    const payload = {
      examName: examName.trim(),
      obtained,
      total,
      selectedPdf,
      existingPdf,
      editingId
    };

    const activeToken = getStoredDriveToken() || accessToken;

    if (selectedPdf && !activeToken) {
      pendingSavePayloadRef.current = payload;
      setSaving(true);
      setMessage("Please connect Google Drive in the popup to upload your PDF...");
      googleLogin();
      return;
    }

    await saveMarksRecord(payload, activeToken);
  }

  // Edit your own marks
  function handleEdit(record) {
    if (record.addedByUid !== user.uid) return;

    setEditingId(record.id);
    setExamName(record.examName);
    setMarksObtained(String(record.marksObtained));
    setTotalMarks(String(record.totalMarks));
    setSelectedPdf(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    if (record.pdfUrl) {
      setExistingPdf({
        fileId: record.pdfFileId || "",
        name: record.pdfName || "Attached PDF",
        url: record.pdfUrl
      });
    } else {
      setExistingPdf(null);
    }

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

                <div className="marks-form-group marks-pdf-group">
                  <div className="marks-pdf-label-row">
                    <label>Upload PDF (Optional)</label>

                    <button
                      type="button"
                      className={`marks-drive-button ${
                        googleConnected ? "connected" : ""
                      }`}
                      onClick={() => {
                        if (!googleConnected) {
                          pendingSavePayloadRef.current = null;
                          googleLogin();
                        }
                      }}
                    >
                      {googleConnected ? (
                        <>
                          <CheckCircle size={14} />
                          Google Drive Connected
                        </>
                      ) : (
                        "Connect Google Drive"
                      )}
                    </button>
                  </div>

                  <label className="marks-pdf-upload-box">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={handlePdfSelect}
                    />

                    <Upload size={24} />

                    <span className="marks-pdf-upload-title">
                      {selectedPdf || existingPdf
                        ? "Choose Another PDF"
                        : "Select Exam / Result PDF"}
                    </span>

                    <span className="marks-pdf-upload-hint">
                      PDF format only
                    </span>
                  </label>

                  {(selectedPdf || existingPdf) && (
                    <div className="marks-selected-pdf">
                      <FileText size={19} />

                      <div className="marks-selected-pdf-info">
                        <span className="marks-selected-pdf-name">
                          {selectedPdf ? selectedPdf.name : existingPdf.name}
                        </span>

                        <span className="marks-selected-pdf-meta">
                          {selectedPdf ? (
                            `${(selectedPdf.size / 1024 / 1024).toFixed(2)} MB`
                          ) : (
                            <a
                              href={existingPdf.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              View attached PDF
                            </a>
                          )}
                        </span>
                      </div>

                      <button
                        type="button"
                        className="marks-remove-pdf-button"
                        onClick={handleRemovePdf}
                        title="Remove PDF"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  )}
                </div>

              </div>

              <button
                className="save-marks-button"
                type="submit"
                disabled={saving}
              >
                {saving ? (
                  <>
                    <LoaderCircle size={18} className="marks-spin" />
                    {selectedPdf ? "Uploading & Saving..." : "Saving..."}
                  </>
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
                    <th>PDF</th>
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
                          {record.pdfUrl ? (
                            <div className="marks-pdf-cell">
                              <a
                                href={record.pdfUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="marks-pdf-link"
                                title={record.pdfName || "View PDF"}
                              >
                                <FileText size={15} />
                                <span>{record.pdfName || "View PDF"}</span>
                                <ExternalLink size={13} />
                              </a>

                              {record.pdfFileId && (
                                <a
                                  href={`https://drive.google.com/uc?export=download&id=${record.pdfFileId}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="marks-pdf-download"
                                  title="Download PDF"
                                >
                                  <Download size={15} />
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="marks-readonly">
                              No PDF
                            </span>
                          )}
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
