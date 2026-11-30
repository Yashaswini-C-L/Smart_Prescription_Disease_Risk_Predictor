import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../services/AuthContext';
import { dashboardService } from '../services/authService';
import {
  FileText,
  AlertTriangle,
  Activity,
  CalendarCheck,
  Clock,
  HeartPulse,
  User,
  RefreshCw,
  AlertCircle
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';

const formatGender = (gender) => {
  if (!gender || typeof gender !== 'string') return 'Not specified';
  return gender.charAt(0).toUpperCase() + gender.slice(1);
};

const Dashboard = () => {
  const { user } = useAuth();
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchSummary = useCallback(async (isMountedRef = { current: true }) => {
    setIsLoading(true);
    setError('');

    try {
      const data = await dashboardService.getSummary();
      if (!isMountedRef.current) return;

      if (data?.success && data?.data) {
        setSummary(data.data);
      } else {
        setError('Unable to load dashboard summary. Please try again.');
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(
        err.response?.data?.message || 'Unable to load dashboard summary. Please try again.'
      );
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const isMountedRef = { current: true };
    fetchSummary(isMountedRef);
    return () => {
      isMountedRef.current = false;
    };
  }, [fetchSummary]);

  if (isLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-forest-dark">Loading patient dashboard...</p>
        <p className="text-xs text-gray-500 mt-1">
          Retrieving your profile summary and health overview.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">Failed to Load Dashboard</h2>
              <p className="text-xs text-red-700 mt-1">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => fetchSummary()}
            className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  const profileUser = summary?.user || user || {};
  const recentRecords = Array.isArray(summary?.recentRecords) ? summary.recentRecords : [];
  const latestRecordDate = recentRecords[0]?.recordDate
    ? new Date(recentRecords[0].recordDate).toLocaleDateString()
    : null;

  const hasAssessment =
    summary?.latestAssessment !== null &&
    summary?.latestAssessment !== undefined &&
    summary?.latestAssessment?.riskScore !== null &&
    summary?.latestAssessment?.riskScore !== undefined;

  const trendData = Array.isArray(summary?.riskTrend) ? summary.riskTrend : [];
  const roadmapItems = Array.isArray(summary?.healthRoadmapSummary)
    ? summary.healthRoadmapSummary
    : [];

  const statCards = [
    {
      title: 'Prescriptions Stored',
      value: summary?.stats?.totalPrescriptions ?? 0,
      label: 'Digital medical records',
      icon: FileText
    },
    {
      title: 'Lab Reports',
      value: summary?.stats?.totalLabReports ?? 0,
      label: 'Diagnostic results logged',
      icon: Activity
    },
    {
      title: 'Active Interactions',
      value: summary?.stats?.drugInteractionsDetected ?? 0,
      label: 'Medication alerts checked',
      icon: AlertTriangle
    },
    {
      title: 'Disease Risk Index',
      value: hasAssessment ? `${summary.latestAssessment.riskScore}%` : 'N/A',
      label: hasAssessment
        ? `${summary.latestAssessment.riskCategory || 'Assessed'} progression risk`
        : (summary?.assessmentStatus?.message || 'No assessment generated yet'),
      icon: HeartPulse
    }
  ];

  const allergiesText =
    Array.isArray(profileUser.allergies) && profileUser.allergies.length > 0
      ? profileUser.allergies.join(', ')
      : 'None recorded';

  const chronicText =
    Array.isArray(profileUser.chronicConditions) && profileUser.chronicConditions.length > 0
      ? profileUser.chronicConditions.join(', ')
      : 'None recorded';

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Welcome Banner */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">Patient Overview</span>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Welcome back, {profileUser.name || 'Patient'}
          </h1>
          <p className="text-xs text-gray-500 mt-1 max-w-2xl leading-relaxed">
            Track your medical history, cross-reference drug combinations, and monitor preventative health metrics.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0 w-full sm:w-auto">
          <div className="w-full sm:w-auto px-3 py-1.5 rounded-lg bg-ivory text-xs font-medium text-forest-dark border border-ivory-dark flex items-center justify-center sm:justify-start gap-1.5">
            <Clock className="w-3.5 h-3.5 text-sage-dark shrink-0" />
            <span>
              {latestRecordDate
                ? `Latest record: ${latestRecordDate}`
                : 'No medical records uploaded yet'}
            </span>
          </div>
        </div>
      </div>

      {/* Patient Profile Summary Card */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 mb-4 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-forest shrink-0" />
            <h2 className="text-sm font-semibold text-forest-dark">Patient Profile Summary</h2>
          </div>
          <Link
            to="/profile"
            className="text-xs font-semibold text-forest hover:text-forest-dark hover:underline self-start sm:self-auto"
          >
            Manage Profile
          </Link>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <div>
            <p className="text-[11px] font-medium text-gray-500">Age</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5">
              {profileUser.age !== undefined && profileUser.age !== null
                ? `${profileUser.age} years`
                : 'Not set'}
            </p>
          </div>

          <div>
            <p className="text-[11px] font-medium text-gray-500">Gender</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5">
              {formatGender(profileUser.gender)}
            </p>
          </div>

          <div>
            <p className="text-[11px] font-medium text-gray-500">Blood Group</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5">
              {profileUser.bloodGroup || 'Not set'}
            </p>
          </div>

          <div className="col-span-2 sm:col-span-1">
            <p className="text-[11px] font-medium text-gray-500">Allergies</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5 truncate" title={allergiesText}>
              {allergiesText}
            </p>
          </div>

          <div className="col-span-2 sm:col-span-2 lg:col-span-1">
            <p className="text-[11px] font-medium text-gray-500">Chronic Conditions</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5 truncate" title={chronicText}>
              {chronicText}
            </p>
          </div>
        </div>
      </div>

      {/* KPI Cards: 1 col on mobile, 2 col on tablet, 4 col on desktop */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {statCards.map((card, i) => {
          const Icon = card.icon;
          return (
            <div
              key={i}
              className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-5 flex flex-col justify-between min-h-[110px]"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-gray-600 truncate mr-2">{card.title}</span>
                <div className="w-8 h-8 rounded-lg bg-ivory flex items-center justify-center text-forest shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div>
                <p className="text-xl sm:text-2xl font-bold text-forest-dark tracking-tight">{card.value}</p>
                <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">{card.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Two Column Section: Health Risk Chart & Roadmap */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Risk Trend Chart */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 min-w-0 overflow-hidden flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4 pb-3 border-b border-gray-100">
            <div>
              <h2 className="text-sm font-semibold text-forest-dark">Health Risk Trend Indicator</h2>
              <p className="text-[11px] sm:text-xs text-gray-400">Assessed longitudinal disease risk</p>
            </div>
            <span
              className={`self-start sm:self-auto text-xs font-medium px-2.5 py-1 rounded-md border shrink-0 ${
                hasAssessment
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-ivory text-forest-dark border-ivory-dark'
              }`}
            >
              {hasAssessment
                ? `${summary.latestAssessment.riskCategory || 'Assessed'} Risk`
                : 'Assessment Pending'}
            </span>
          </div>

          <div className="h-60 sm:h-64 w-full min-w-0">
            {trendData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 10, right: 10, left: -22, bottom: 0 }}>
                  <defs>
                    <linearGradient id="riskGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#263B36" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#263B36" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E7E2D5" vertical={false} />
                  <XAxis dataKey="month" stroke="#8E9F86" fontSize={11} tickLine={false} />
                  <YAxis domain={[0, 100]} stroke="#8E9F86" fontSize={11} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '8px',
                      border: '1px solid #E7E2D5',
                      fontSize: '12px'
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="riskScore"
                    stroke="#263B36"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#riskGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full rounded-lg border border-dashed border-ivory-dark bg-ivory-light/50 flex flex-col items-center justify-center p-6 text-center">
                <Activity className="w-8 h-8 text-sage-dark mb-2" />
                <p className="text-sm font-medium text-forest-dark">
                  No Disease Risk Assessment Available
                </p>
                <p className="text-xs text-gray-500 mt-1 max-w-sm leading-relaxed">
                  {summary?.assessmentStatus?.message ||
                    'An actual risk prediction has not yet been generated. Longitudinal trends will appear once an ML assessment is completed.'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Health Monitoring Roadmap Preview */}
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-gray-100">
              <h2 className="text-sm font-semibold text-forest-dark">Monitoring Roadmap</h2>
              <CalendarCheck className="w-4 h-4 text-forest shrink-0" />
            </div>

            {roadmapItems.length > 0 ? (
              <div className="space-y-3.5 sm:space-y-4">
                {roadmapItems.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <span className="w-16 shrink-0 text-[10px] sm:text-[11px] font-semibold text-forest bg-sage-light/30 px-2 py-1 rounded text-center">
                      {item.interval}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-forest-dark">{item.task}</p>
                      {item.status && (
                        <p className="text-[11px] text-gray-500">{item.status}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-ivory-dark bg-ivory-light/50 p-5 text-center my-2">
                <CalendarCheck className="w-7 h-7 text-sage-dark mx-auto mb-2" />
                <p className="text-xs font-medium text-forest-dark">
                  No Personalized Roadmap Available
                </p>
                <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
                  {summary?.roadmapStatus?.message ||
                    'Preventive follow-up milestones will appear once a risk assessment is generated.'}
                </p>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-gray-100 mt-4">
            <p className="text-[11px] text-gray-400">
              Personalized follow-up recommendations will be populated by the ML Risk & Roadmap module.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
