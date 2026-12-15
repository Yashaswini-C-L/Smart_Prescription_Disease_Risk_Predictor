// Temporary preview entry. Member 1's App.jsx and authentication files stay unchanged.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './services/AuthContext';
import { PatientProvider } from './services/PatientContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import DrugInteractions from './pages/DrugInteractions';
import './index.css';

function ProtectedPreview() {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <p className="p-6 text-forest" role="status">Loading session…</p>;
  return isAuthenticated ? <Layout /> : <Navigate to="/login" replace />;
}

createRoot(document.getElementById('root')).render(
  <AuthProvider><PatientProvider><BrowserRouter>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<ProtectedPreview />}>
        <Route path="/interactions" element={<DrugInteractions />} />
        <Route path="*" element={<Navigate to="/interactions" replace />} />
      </Route>
    </Routes>
  </BrowserRouter></PatientProvider></AuthProvider>
);
