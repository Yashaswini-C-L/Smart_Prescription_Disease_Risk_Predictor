import React, { useEffect } from 'react';
import RecordUploadForm from '../components/RecordUploadForm';

const UploadPrescription = () => {
  useEffect(() => {
    document.title = 'Upload Prescription | Prescription AI';
  }, []);

  return <RecordUploadForm recordType="prescription" />;
};

export default UploadPrescription;
