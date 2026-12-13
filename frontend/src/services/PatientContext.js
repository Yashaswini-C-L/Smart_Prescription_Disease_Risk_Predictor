import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo
} from 'react';
import { useAuth } from './AuthContext';
import { patientService } from './patientService';

export const SELECTED_PATIENT_STORAGE_KEY = 'selectedPatientProfileId';

const DEFAULT_CONTEXT = {
  patients: [],
  archivedPatients: [],
  selectedPatientId: null,
  selectedPatient: null,
  loading: false,
  archivedLoading: false,
  error: '',
  archivedError: '',
  selectPatient: () => false,
  refreshPatients: async () => {},
  refreshArchivedPatients: async () => {},
  createPatient: async () => ({ success: false }),
  updatePatient: async () => ({ success: false }),
  archivePatient: async () => ({ success: false }),
  restorePatient: async () => ({ success: false })
};

const PatientContext = createContext(DEFAULT_CONTEXT);

export const resolveSelectedPatientId = (activePatients, preferredId) => {
  if (!Array.isArray(activePatients) || activePatients.length === 0) {
    return null;
  }

  if (preferredId) {
    const matched = activePatients.find(
      (profile) => profile && profile._id === preferredId && profile.isActive !== false
    );
    if (matched) {
      return matched._id;
    }
  }

  const selfProfile = activePatients.find(
    (profile) => profile && profile.relationship === 'self' && profile.isActive !== false
  );
  if (selfProfile) {
    return selfProfile._id;
  }

  const firstActive = activePatients.find((profile) => profile && profile.isActive !== false);
  return firstActive ? firstActive._id : null;
};

export const PatientProvider = ({ children }) => {
  const { isAuthenticated, loading: authLoading, token, user } = useAuth() || {};

  const [patients, setPatients] = useState([]);
  const [archivedPatients, setArchivedPatients] = useState([]);
  const [selectedPatientId, setSelectedPatientId] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(authLoading || isAuthenticated));
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [error, setError] = useState('');
  const [archivedError, setArchivedError] = useState('');

  const refreshPatients = useCallback(
    async (isMountedRef = { current: true }, { silent = false } = {}) => {
      if (!silent) {
        setLoading(true);
        setError('');
      }

      try {
        const response = await patientService.getPatients();
        if (!isMountedRef.current) return;

        if (response?.success && Array.isArray(response?.data?.patients)) {
          const activeProfiles = response.data.patients
            .filter((profile) => profile && profile._id && profile.isActive !== false)
            .sort((a, b) => {
              if (a.relationship === 'self' && b.relationship !== 'self') return -1;
              if (a.relationship !== 'self' && b.relationship === 'self') return 1;
              return 0;
            });

          setPatients(activeProfiles);

          const storedId = localStorage.getItem(SELECTED_PATIENT_STORAGE_KEY);
          const resolvedId = resolveSelectedPatientId(activeProfiles, storedId);
          setSelectedPatientId(resolvedId);

          if (resolvedId) {
            localStorage.setItem(SELECTED_PATIENT_STORAGE_KEY, resolvedId);
          } else {
            localStorage.removeItem(SELECTED_PATIENT_STORAGE_KEY);
          }
        } else if (!silent) {
          setPatients([]);
          setSelectedPatientId(null);
          setError('Unable to load family profiles. Please try again.');
        }
      } catch (err) {
        if (!isMountedRef.current) return;
        if (!silent) {
          setError(
            err?.response?.data?.message || 'Unable to load family profiles. Please try again.'
          );
        }
      } finally {
        if (isMountedRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    []
  );

  const refreshArchivedPatients = useCallback(
    async (isMountedRef = { current: true }, { silent = false } = {}) => {
      if (typeof patientService.getArchivedPatients !== 'function') {
        return;
      }

      if (!silent) {
        setArchivedLoading(true);
        setArchivedError('');
      }

      try {
        const response = await patientService.getArchivedPatients();
        if (!isMountedRef.current) return;

        if (response?.success && Array.isArray(response?.data?.patients)) {
          const archivedList = response.data.patients.filter(
            (profile) => profile && profile._id && profile.isActive === false
          );
          setArchivedPatients(archivedList);
        } else if (!silent) {
          setArchivedPatients([]);
          setArchivedError('Unable to load archived family profiles. Please try again.');
        }
      } catch (err) {
        if (!isMountedRef.current) return;
        if (!silent) {
          setArchivedError(
            err?.response?.data?.message ||
              'Unable to load archived family profiles. Please try again.'
          );
        }
      } finally {
        if (isMountedRef.current && !silent) {
          setArchivedLoading(false);
        }
      }
    },
    []
  );

  const userIdentifier = user?.id || user?._id || null;

  useEffect(() => {
    if (authLoading) {
      return undefined;
    }

    if (!isAuthenticated) {
      setPatients([]);
      setArchivedPatients([]);
      setSelectedPatientId(null);
      setError('');
      setArchivedError('');
      setLoading(false);
      setArchivedLoading(false);
      localStorage.removeItem(SELECTED_PATIENT_STORAGE_KEY);
      return undefined;
    }

    const isMountedRef = { current: true };
    refreshPatients(isMountedRef);

    return () => {
      isMountedRef.current = false;
    };
  }, [authLoading, isAuthenticated, token, userIdentifier, refreshPatients]);

  const selectPatient = useCallback(
    (patientId) => {
      const target = patients.find(
        (profile) => profile && profile._id === patientId && profile.isActive !== false
      );
      if (!target) {
        return false;
      }

      setSelectedPatientId(target._id);
      localStorage.setItem(SELECTED_PATIENT_STORAGE_KEY, target._id);
      return true;
    },
    [patients]
  );

  const createPatient = useCallback(async (patientData) => {
    const response = await patientService.createPatient(patientData);

    if (response?.success && response?.data?.patient) {
      const created = response.data.patient;
      if (created._id && created.isActive !== false) {
        setPatients((prev) => {
          const exists = prev.some((profile) => profile._id === created._id);
          const nextList = exists ? prev : [...prev, created];
          return [...nextList].sort((a, b) => {
            if (a.relationship === 'self' && b.relationship !== 'self') return -1;
            if (a.relationship !== 'self' && b.relationship === 'self') return 1;
            return 0;
          });
        });
      }
    }

    return response;
  }, []);

  const updatePatient = useCallback(async (patientId, patientData) => {
    const response = await patientService.updatePatient(patientId, patientData);

    if (response?.success && response?.data?.patient) {
      const updated = response.data.patient;
      if (updated._id && updated.isActive !== false) {
        setPatients((prev) => {
          const updatedList = prev.map((profile) =>
            profile && profile._id === updated._id ? updated : profile
          );
          return [...updatedList].sort((a, b) => {
            if (a.relationship === 'self' && b.relationship !== 'self') return -1;
            if (a.relationship !== 'self' && b.relationship === 'self') return 1;
            return 0;
          });
        });
      }
    }

    return response;
  }, []);

  const archivePatient = useCallback(
    async (patientId) => {
      const response = await patientService.archivePatient(patientId);

      if (response?.success) {
        const currentRemaining = patients.filter(
          (profile) => profile && profile._id !== patientId && profile.isActive !== false
        );
        setPatients(currentRemaining);

        const nextPreferredId = selectedPatientId === patientId ? null : selectedPatientId;
        const resolvedId = resolveSelectedPatientId(currentRemaining, nextPreferredId);
        setSelectedPatientId(resolvedId);
        if (resolvedId) {
          localStorage.setItem(SELECTED_PATIENT_STORAGE_KEY, resolvedId);
        } else {
          localStorage.removeItem(SELECTED_PATIENT_STORAGE_KEY);
        }

        await Promise.all([
          refreshPatients({ current: true }, { silent: true }),
          refreshArchivedPatients({ current: true }, { silent: true })
        ]);
      }

      return response;
    },
    [patients, selectedPatientId, refreshPatients, refreshArchivedPatients]
  );

  const restorePatient = useCallback(
    async (patientId) => {
      const response = await patientService.restorePatient(patientId);

      if (response?.success && response?.data?.patient) {
        const restored = response.data.patient;
        setArchivedPatients((prev) =>
          prev.filter((profile) => profile && profile._id !== restored._id)
        );
        if (restored._id && restored.isActive !== false) {
          setPatients((prev) => {
            const exists = prev.some((profile) => profile._id === restored._id);
            const nextList = exists
              ? prev.map((profile) => (profile._id === restored._id ? restored : profile))
              : [...prev, restored];
            return [...nextList].sort((a, b) => {
              if (a.relationship === 'self' && b.relationship !== 'self') return -1;
              if (a.relationship !== 'self' && b.relationship === 'self') return 1;
              return 0;
            });
          });
        }

        await Promise.all([
          refreshPatients({ current: true }, { silent: true }),
          refreshArchivedPatients({ current: true }, { silent: true })
        ]);
      }

      return response;
    },
    [refreshPatients, refreshArchivedPatients]
  );

  const selectedPatient = useMemo(
    () => patients.find((profile) => profile._id === selectedPatientId) || null,
    [patients, selectedPatientId]
  );

  const value = useMemo(
    () => ({
      patients,
      archivedPatients,
      selectedPatientId,
      selectedPatient,
      loading,
      archivedLoading,
      error,
      archivedError,
      selectPatient,
      refreshPatients,
      refreshArchivedPatients,
      createPatient,
      updatePatient,
      archivePatient,
      restorePatient
    }),
    [
      patients,
      archivedPatients,
      selectedPatientId,
      selectedPatient,
      loading,
      archivedLoading,
      error,
      archivedError,
      selectPatient,
      refreshPatients,
      refreshArchivedPatients,
      createPatient,
      updatePatient,
      archivePatient,
      restorePatient
    ]
  );

  return <PatientContext.Provider value={value}>{children}</PatientContext.Provider>;
};

export const usePatient = () => useContext(PatientContext);
