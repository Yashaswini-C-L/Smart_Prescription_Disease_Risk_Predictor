import React from 'react';
import { Link } from 'react-router-dom';
import { Bell, ShieldCheck, HeartPulse, Menu, Users, ArrowLeftRight } from 'lucide-react';
import { useAuth } from '../services/AuthContext';
import { usePatient } from '../services/PatientContext';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const Navbar = ({ title = "Dashboard", onOpenMobileSidebar = () => {} }) => {
  const { user } = useAuth();
  const { selectedPatient, loading: patientLoading } = usePatient() || {};

  const relationshipLabel = selectedPatient?.relationship
    ? formatRelationship(selectedPatient.relationship)
    : null;

  return (
    <header className="h-16 bg-white border-b border-ivory-dark/60 px-4 sm:px-6 flex items-center justify-between gap-2 shadow-subtle shrink-0">
      {/* Left: Mobile Menu Button + Page Title & Breadcrumb */}
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          className="md:hidden p-2 -ml-1 text-forest-dark hover:text-forest hover:bg-ivory rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-forest shrink-0"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5 text-forest" />
        </button>

        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-semibold text-forest-dark truncate">
            {title}
          </h2>
          <p className="text-[11px] sm:text-xs text-gray-500 hidden sm:block truncate">
            Patient Health Management Portal
          </p>
        </div>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Global Active Patient Indicator + Switch Link */}
        <Link
          to="/family"
          data-testid="navbar-active-patient"
          title="Switch active patient in Family Management"
          className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg bg-ivory border border-ivory-dark hover:border-sage-dark text-xs transition-colors max-w-[220px] sm:max-w-[290px]"
        >
          <Users className="w-3.5 h-3.5 text-forest shrink-0" />
          <span className="truncate text-forest-dark">
            {patientLoading ? (
              'Loading patient...'
            ) : selectedPatient ? (
              <>
                <span className="hidden sm:inline text-gray-500 font-normal">Viewing patient: </span>
                <strong className="font-semibold">{selectedPatient.name}</strong>
                {relationshipLabel ? (
                  <span className="text-gray-600 font-normal"> ({relationshipLabel})</span>
                ) : null}
              </>
            ) : (
              <span className="text-gray-600">Select patient</span>
            )}
          </span>
          <ArrowLeftRight className="w-3 h-3 text-forest/80 shrink-0" aria-hidden="true" />
        </Link>

        {/* System Status Pill (Desktop only) */}
        <div className="hidden xl:flex items-center gap-2 px-3 py-1 rounded-full bg-sage-light/30 border border-sage/40 text-forest text-xs font-medium">
          <HeartPulse className="w-3.5 h-3.5 text-forest" />
          <span>Health Monitoring Active</span>
        </div>

        {/* Security / Session Indicator (Tablet and Desktop) */}
        <div
          className="hidden lg:flex items-center gap-1.5 text-xs text-gray-600 bg-ivory px-2.5 py-1 rounded border border-ivory-dark"
          title="Protected with 256-bit encryption"
        >
          <ShieldCheck className="w-4 h-4 text-forest shrink-0" />
          <span>Encrypted Session</span>
        </div>

        {/* Notifications / Alerts Placeholder */}
        <button
          className="relative p-2 text-gray-600 hover:text-forest hover:bg-ivory rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-forest"
          title="Notifications"
          aria-label="View notifications"
        >
          <Bell className="w-4 h-4" />
          <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-emerald-600 rounded-full"></span>
        </button>

        {/* Authenticated Account Owner Avatar (kept distinct from selected patient) */}
        <div
          className="w-8 h-8 rounded-full bg-forest text-ivory flex items-center justify-center font-medium text-xs shadow-sm shrink-0"
          title={`Account Owner: ${user?.name || 'Owner'}`}
          aria-label={`Account Owner: ${user?.name || 'Owner'}`}
        >
          {user?.name ? user.name.charAt(0).toUpperCase() : 'U'}
        </div>
      </div>
    </header>
  );
};

export default Navbar;
