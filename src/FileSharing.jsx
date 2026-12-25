import { useState } from "react";

import {
  FolderOpen,
  ArrowLeft,
  Upload,
  FileText,
  Image as ImageIcon,
  HardDrive,
  CheckCircle,
  LoaderCircle,
  ExternalLink,
  RefreshCw,
  Download
} from "lucide-react";

import { useGoogleLogin } from "@react-oauth/google";

import "./FileSharing.css";

const DRIVE_FOLDER_ID = import.meta.env.VITE_GOOGLE_DRIVE_FOLDER_ID;

function FileSharing({ user, onBack }) {
  const [googleConnected, setGoogleConnected] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [sharedFiles, setSharedFiles] = useState([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  const googleLogin = useGoogleLogin({
    scope: "https://www.googleapis.com/auth/drive",

    onSuccess: async (tokenResponse) => {
      setAccessToken(tokenResponse.access_token);
      setGoogleConnected(true);
      setMessage("Google Drive connected successfully!");

      await loadSharedFiles(tokenResponse.access_token);
    },

    onError: () => {
      setMessage("Google login failed. Please try again.");
    }
  });

  async function loadSharedFiles(token = accessToken) {
    if (!token) return;

    setLoading(true);

    try {
      const query = encodeURIComponent(
        `'${DRIVE_FOLDER_ID}' in parents and trashed = false`
      );

      const response = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,mimeType,size,webViewLink,createdTime)&orderBy=createdTime desc`,
        {
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error?.message || "Could not load shared files."
        );
      }

      setSharedFiles(data.files || []);
    } catch (error) {
      setMessage(error.message || "Could not load shared files.");
    } finally {
      setLoading(false);
    }
  }

  function handleFileSelect(event) {
    const files = Array.from(event.target.files || []);

    const allowedFiles = files.filter((file) => {
      return (
        file.type === "application/pdf" ||
        file.type === "image/jpeg" ||
        file.type === "image/png"
      );
    });

    if (allowedFiles.length !== files.length) {
      setMessage("Only PDF, JPG, JPEG and PNG files are allowed.");
    } else {
      setMessage("");
    }

    setSelectedFiles(allowedFiles);
  }

  async function handleUpload() {
    if (!googleConnected || !accessToken) {
      setMessage("Please connect Google Drive first.");
      return;
    }

    if (selectedFiles.length === 0) {
      setMessage("Please select a PDF or image first.");
      return;
    }

    setUploading(true);
    setMessage("");

    try {
      for (const file of selectedFiles) {
        const metadata = {
          name: file.name,
          mimeType: file.type,
          parents: [DRIVE_FOLDER_ID]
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
              Authorization: `Bearer ${accessToken}`
            },
            body: formData
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error?.message || `Upload failed for ${file.name}`
          );
        }
      }

      setSelectedFiles([]);
      setMessage("All selected files uploaded successfully!");

      await loadSharedFiles(accessToken);
    } catch (error) {
      setMessage(error.message || "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function formatFileSize(size) {
    if (!size) return "Unknown size";

    return `${(Number(size) / 1024 / 1024).toFixed(2)} MB`;
  }

  function getFileIcon(file) {
    if (file.mimeType === "application/pdf") {
      return <FileText size={22} />;
    }

    return <ImageIcon size={22} />;
  }

  function getFileUrl(file) {
    return (
      file.webViewLink ||
      `https://drive.google.com/file/d/${file.id}/view`
    );
  }

  return (
    <div className="file-sharing-page">

      <header className="file-sharing-header">

        <button
          className="file-sharing-back"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft size={18} />
          Back to Dashboard
        </button>

        <div className="file-sharing-heading">

          <div className="file-sharing-main-icon">
            <FolderOpen size={30} />
          </div>

          <div>
            <h1>Material</h1>
            <p>Upload and share study materials with your study group.</p>
          </div>

        </div>

      </header>

      <main className="file-sharing-content">

        <section className="drive-connect-card">

          <div className="drive-connect-icon">
            <HardDrive size={30} />
          </div>

          <div className="drive-connect-info">
            <h2>Google Drive</h2>
            <p>
              Connect your Google account to upload and access study materials.
            </p>
          </div>

          <button
            className={`drive-connect-button ${
              googleConnected ? "connected" : ""
            }`}
            onClick={() => {
              if (!googleConnected) googleLogin();
            }}
            type="button"
          >
            {googleConnected ? (
              <>
                <CheckCircle size={18} />
                Connected
              </>
            ) : (
              "Connect Google Drive"
            )}
          </button>

        </section>

        <section className="file-upload-card">

          <div className="file-upload-title">
            <Upload size={22} />
            <h2>Upload Material</h2>
          </div>

          <p className="file-upload-description">
            
          </p>

          <label className="file-upload-area">

            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              multiple
              onChange={handleFileSelect}
            />

            <Upload size={35} />

            <h3>Select Files</h3>

            <p>PDF, JPG, JPEG and PNG</p>

          </label>

          {selectedFiles.length > 0 && (
            <div className="selected-files">

              <h3>Selected Files</h3>

              {selectedFiles.map((file, index) => (
                <div
                  className="selected-file"
                  key={`${file.name}-${index}`}
                >

                  {file.type === "application/pdf" ? (
                    <FileText size={20} />
                  ) : (
                    <ImageIcon size={20} />
                  )}

                  <span>{file.name}</span>

                  <small>
                    {(file.size / 1024 / 1024).toFixed(2)} MB
                  </small>

                </div>
              ))}

            </div>
          )}

          <button
            className="file-upload-button"
            onClick={handleUpload}
            disabled={uploading}
            type="button"
          >
            {uploading ? (
              <>
                <LoaderCircle size={18} />
                Uploading...
              </>
            ) : (
              <>
                <Upload size={18} />
                Upload to Google Drive
              </>
            )}
          </button>

          {message && (
            <p className="file-sharing-message">
              {message}
            </p>
          )}

        </section>

        <section className="shared-files-section">

          <button
            className="file-upload-button"
            onClick={() => loadSharedFiles()}
            disabled={loading || !googleConnected}
            type="button"
          >
            {loading ? (
              <>
                <LoaderCircle size={18} />
                Loading Files...
              </>
            ) : (
              <>
                <RefreshCw size={18} />
                Refresh Shared Material
              </>
            )}
          </button>

          {sharedFiles.length === 0 && !loading && (
            <div className="shared-files-empty">
              <FolderOpen size={40} />
              <h3>No shared material yet</h3>
              <p>Upload your first PDF or image to get started.</p>
            </div>
          )}

          {sharedFiles.length > 0 && (
            <div className="shared-files-list">

              {sharedFiles.map((file) => (
                <div
                  className="shared-file-item"
                  key={file.id}
                >

                  <div className="shared-file-icon">
                    {getFileIcon(file)}
                  </div>

                  <div className="shared-file-info">

                    <h3>
                      <a
                        href={getFileUrl(file)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {file.name}
                      </a>
                    </h3>

                    <p>{formatFileSize(file.size)}</p>

                  </div>

                  <a
                    className="shared-file-action"
                    href={getFileUrl(file)}
                    target="_blank"
                    rel="noreferrer"
                    title="Open file"
                  >
                    <ExternalLink size={18} />
                  </a>

                  <a
                    className="shared-file-action"
                    href={`https://drive.google.com/uc?export=download&id=${file.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Download file"
                  >
                    <Download size={18} />
                  </a>

                </div>
              ))}

            </div>
          )}

        </section>

      </main>

    </div>
  );
}

export default FileSharing;