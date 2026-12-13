import React, { useState, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../services/AuthContext';
import { Lock, Mail, AlertCircle, CheckCircle2, ArrowRight, RotateCcw } from 'lucide-react';

const MAX_PASSWORD_UTF8_BYTES = 72;
const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const getUtf8ByteLength = (value) => {
  if (!value || typeof value !== 'string') return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return unescape(encodeURIComponent(value)).length;
};

export const getSafeReactivateErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (status === 400) {
    if (serverMessage && /already active/i.test(serverMessage)) {
      return 'Your account is already active. Please sign in normally.';
    }
    return serverMessage || 'Please provide a valid registered email and password.';
  }
  if (status === 429) {
    return serverMessage || 'Too many reactivation attempts. Please wait 15 minutes and try again.';
  }
  if (status >= 500) {
    return 'A server error occurred while reactivating your account. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Invalid email or password. Please try again.';
};

const Login = () => {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isSubmittingRef = useRef(false);
  const { login, reactivateAccount } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const statusBanner = location.state?.successMessage || '';

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setPassword('');
    setIsSubmitting(false);
    isSubmittingRef.current = false;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;

    setError('');

    if (mode === 'reactivate') {
      const normalizedEmail = email.trim().toLowerCase();
      if (!normalizedEmail || !EMAIL_REGEX.test(normalizedEmail)) {
        setError('Please enter a valid registered email address.');
        return;
      }
      if (!password) {
        setError('Please enter your account password.');
        return;
      }
      if (getUtf8ByteLength(password) > MAX_PASSWORD_UTF8_BYTES) {
        setError('Password cannot exceed 72 bytes in UTF-8 encoding.');
        return;
      }

      isSubmittingRef.current = true;
      setIsSubmitting(true);

      try {
        await reactivateAccount({ email: normalizedEmail, password });
        navigate('/', {
          replace: true,
          state: {
            successMessage: 'Your account has been reactivated. Welcome back!'
          }
        });
      } catch (err) {
        setError(getSafeReactivateErrorMessage(err));
      } finally {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
      }
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
      await login({ email, password });
      navigate('/');
    } catch (err) {
      setError(
        err.response?.data?.message || 'Invalid email or password. Please try again.'
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const isReactivateMode = mode === 'reactivate';

  return (
    <div className="min-h-screen bg-ivory flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full">
        {/* Brand header */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="inline-flex w-12 h-12 rounded-xl bg-forest items-center justify-center text-ivory font-bold text-xl mb-3 shadow-sm">
            SP
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-forest-dark">Smart Prescription</h1>
          <p className="text-xs sm:text-sm text-gray-600 mt-1">Disease Risk & Medication Safety Portal</p>
        </div>

        {/* Card */}
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-8">
          <h2 className="text-base sm:text-lg font-semibold text-forest-dark mb-1">
            {isReactivateMode ? 'Reactivate archived account' : 'Welcome back'}
          </h2>
          <p className="text-xs text-gray-500 mb-5 sm:mb-6">
            {isReactivateMode
              ? 'Enter your registered email and password to restore access to your account and preserved family profiles.'
              : 'Enter your registered credentials to access your portal'}
          </p>

          {statusBanner && !error && !isReactivateMode && (
            <div
              role="status"
              className="mb-5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{statusBanner}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate={isReactivateMode} className="space-y-4">
            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-semibold uppercase tracking-wider text-gray-600 mb-1.5"
              >
                Email Address
              </label>
              <div className="relative">
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="patient@example.com"
                  className="w-full px-3.5 py-2.5 pl-10 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest focus:border-transparent transition"
                />
                <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-semibold uppercase tracking-wider text-gray-600"
                >
                  Password
                </label>
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 pl-10 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest focus:border-transparent transition"
                />
                <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-[44px] mt-2 bg-forest hover:bg-forest-dark text-white font-medium py-2.5 px-4 rounded-lg text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-70"
            >
              {isReactivateMode ? (
                <>
                  <RotateCcw className="w-4 h-4" />
                  <span>{isSubmitting ? 'Reactivating...' : 'Reactivate Account'}</span>
                </>
              ) : (
                <>
                  <span>{isSubmitting ? 'Authenticating...' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="mt-5 pt-5 border-t border-gray-100 space-y-3 text-center">
            {isReactivateMode ? (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-xs font-semibold text-forest hover:underline"
              >
                Back to Sign In
              </button>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => switchMode('reactivate')}
                  className="text-xs font-semibold text-amber-800 hover:text-amber-900 hover:underline inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reactivate archived account</span>
                </button>
              </div>
            )}

            <p className="text-xs text-gray-600">
              Don't have an account yet?{' '}
              <Link to="/register" className="font-semibold text-forest hover:underline">
                Create Account
              </Link>
            </p>
          </div>
        </div>

        {/* Disclaimer */}
        <p className="text-center text-[11px] text-gray-500 mt-6 leading-relaxed">
          For educational & research evaluation purposes. Not a replacement for professional clinical care.
        </p>
      </div>
    </div>
  );
};

export default Login;
