import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: "AIzaSyCJXAf9fWHBZgBhIn1XWp525uYL-ATYt6M",
  authDomain: "private-study-app.firebaseapp.com",
  projectId: "private-study-app",
  storageBucket: "private-study-app.firebasestorage.app",
  messagingSenderId: "471479544720",
  appId: "1:471479544720:web:c7ff3e4554d9f225112115"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
