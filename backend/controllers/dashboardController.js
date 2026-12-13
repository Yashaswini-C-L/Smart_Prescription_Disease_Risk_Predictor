const mongoose = require('mongoose');
const MedicalRecord = require('../models/MedicalRecord');

// @desc    Get dashboard summary metrics for patient
// @route   GET /api/dashboard/summary
// @access  Private
const getDashboardSummary = async (req, res) => {
  try {
    let totalPrescriptions = 0;
    let totalLabReports = 0;
    let activeMedicationsCount = 0;
    let recentRecords = [];

    // Aggregate Member 2 medical record metrics when MongoDB connection is active
    if (mongoose.connection.readyState === 1) {
      const userRecords = await MedicalRecord.find({ userId: req.user._id })
        .sort({ recordDate: -1, createdAt: -1 })
        .select('recordType title recordDate doctorOrLabName disease fileUrl fileName medicines')
        .lean();

      const uniqueMedicines = new Set();
      for (const record of userRecords) {
        if (record.recordType === 'prescription') {
          totalPrescriptions += 1;
        } else if (record.recordType === 'lab_report') {
          totalLabReports += 1;
        }

        if (Array.isArray(record.medicines)) {
          for (const med of record.medicines) {
            const medName = typeof med === 'string' ? med.trim() : med?.name?.trim();
            if (medName) {
              uniqueMedicines.add(medName.toLowerCase());
            }
          }
        }
      }

      activeMedicationsCount = uniqueMedicines.size;
      recentRecords = userRecords.slice(0, 5);
    }

    const summaryData = {
      user: {
        id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        age: req.user.age ?? null,
        gender: req.user.gender || null,
        bloodGroup: req.user.bloodGroup || null,
        allergies: Array.isArray(req.user.allergies) ? req.user.allergies : [],
        chronicConditions: Array.isArray(req.user.chronicConditions) ? req.user.chronicConditions : []
      },
      stats: {
        totalPrescriptions,
        totalLabReports,
        activeMedicationsCount,
        drugInteractionsDetected: 0
      },
      latestAssessment: null,
      assessmentStatus: {
        available: false,
        message: 'No disease risk assessment has been generated yet.'
      },
      riskTrend: [],
      recentRecords,
      healthRoadmapSummary: [],
      roadmapStatus: {
        available: false,
        message: 'No personalized health roadmap has been generated yet.'
      }
    };

    res.status(200).json({
      success: true,
      data: summaryData
    });
  } catch (error) {
    const errorName = error?.name || 'DashboardError';
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
    console.error(`[Dashboard Error] Summary retrieval failure: ${errorName}${errorCode}`);
    res.status(500).json({
      success: false,
      message: 'Server error retrieving dashboard summary'
    });
  }
};

module.exports = {
  getDashboardSummary
};
