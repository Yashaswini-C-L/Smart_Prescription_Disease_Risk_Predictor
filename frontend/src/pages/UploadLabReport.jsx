import React, { useEffect } from 'react';
import RecordUploadForm from '../components/RecordUploadForm';

const UploadLabReport = () => {
  useEffect(() => {
    document.title = 'Upload Laboratory Report | Prescription AI';
  }, []);

  return <RecordUploadForm recordType="lab_report" />;
};

export default UploadLabReport;
