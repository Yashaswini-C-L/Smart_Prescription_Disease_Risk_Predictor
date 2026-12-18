import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './services/AuthContext';
import { PatientProvider } from './services/PatientContext';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import FamilyManagement from './pages/FamilyManagement';
import Profile from './pages/Profile';
import MedicalTimeline from './pages/MedicalTimeline';
import UploadPrescription from './pages/UploadPrescription';
import UploadLabReport from './pages/UploadLabReport';
import RecordDetail from './pages/RecordDetail';
import DrugInteractions from './pages/DrugInteractions';
import RiskAssessment from './pages/RiskAssessment';
import HealthRoadmap from './pages/HealthRoadmap';
import Login from './pages/Login';
import Register from './pages/Register';

// Protected Route Guard
const ProtectedRoute = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-ivory flex items-center justify-center text-forest text-sm font-medium">
        Loading session...
      </div>
    );
  }

  return isAuthenticated ? children : <Navigate to="/login" replace />;
};

function App() {
  return (
    <AuthProvider>
      <PatientProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Auth Routes */}
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />

            {/* Protected Application Routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="family" element={<FamilyManagement />} />
              <Route path="profile" element={<Profile />} />

            {/* Member 2: Medical Record Management */}
            <Route path="timeline" element={<MedicalTimeline />} />
            <Route path="timeline/upload-prescription" element={<UploadPrescription />} />
            <Route path="timeline/upload-lab-report" element={<UploadLabReport />} />
            <Route path="timeline/:id" element={<RecordDetail />} />

            {/* Module 3 & Module 4 Routes */}
            <Route path="interactions" element={<DrugInteractions />} />
            <Route path="risk-assessment" element={<RiskAssessment />} />
            <Route path="roadmap" element={<HealthRoadmap />} />
          </Route>

            {/* Catch all */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </PatientProvider>
    </AuthProvider>
  );
}

export default App;
