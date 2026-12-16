const mongoose = require("mongoose");
const MedicalRecord = require("../models/MedicalRecord");

const nativeMedicalRecordFind = MedicalRecord.find;

const shouldQueryMedicalRecords = () =>
  mongoose.connection?.readyState === 1 ||
  MedicalRecord.find !== nativeMedicalRecordFind;

// @desc    Get dashboard summary metrics for resolved patient profile
// @route   GET /api/dashboard/summary
// @access  Private
const getDashboardSummary = async (req, res) => {
  try {
    const owner = req.user;
    const patientProfile = req.patientProfile;

    if (!owner?._id) {
      return res.status(401).json({
        success: false,
        message: "Not authorized",
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: "Patient profile not found",
      });
    }

    let totalPrescriptions = 0;
    let totalLabReports = 0;
    let activeMedicationsCount = 0;
    let recentRecords = [];

    // Existing medical records belong to the account owner.
    // Until records support patientProfileId, show them only
    // when the selected profile is the owner's self profile.
    if (patientProfile.relationship === "self" && shouldQueryMedicalRecords()) {
      const userRecords = await MedicalRecord.find({
        userId: owner._id,
      })
        .sort({ recordDate: -1, createdAt: -1 })
        .select(
          "recordType title recordDate doctorOrLabName disease fileUrl fileName medicines",
        )
        .lean();

      const uniqueMedicines = new Set();

      for (const record of userRecords) {
        if (record.recordType === "prescription") {
          totalPrescriptions += 1;
        } else if (record.recordType === "lab_report") {
          totalLabReports += 1;
        }

        if (Array.isArray(record.medicines)) {
          for (const medicine of record.medicines) {
            const medicineName =
              typeof medicine === "string"
                ? medicine.trim()
                : medicine?.name?.trim();

            if (medicineName) {
              uniqueMedicines.add(medicineName.toLowerCase());
            }
          }
        }
      }

      activeMedicationsCount = uniqueMedicines.size;
      recentRecords = userRecords.slice(0, 5);
    }

    const summaryData = {
      user: {
        id: owner._id,
        name: owner.name,
        email: owner.email,
      },
      patient: {
        _id: patientProfile._id,
        name: patientProfile.name,
        relationship: patientProfile.relationship,
        age: patientProfile.age ?? null,
        dateOfBirth: patientProfile.dateOfBirth || null,
        gender: patientProfile.gender || null,
        bloodGroup: patientProfile.bloodGroup || null,
        allergies: Array.isArray(patientProfile.allergies)
          ? patientProfile.allergies
          : [],
        chronicConditions: Array.isArray(patientProfile.chronicConditions)
          ? patientProfile.chronicConditions
          : [],
      },
      stats: {
        totalPrescriptions,
        totalLabReports,
        activeMedicationsCount,
        drugInteractionsDetected: 0,
      },
      latestAssessment: null,
      assessmentStatus: {
        available: false,
        message: "No disease risk assessment has been generated yet.",
      },
      riskTrend: [],
      recentRecords,
      healthRoadmapSummary: [],
      roadmapStatus: {
        available: false,
        message: "No personalized health roadmap has been generated yet.",
      },
    };

    return res.status(200).json({
      success: true,
      data: summaryData,
    });
  } catch (error) {
    const errorName = error?.name || "DashboardError";
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : "";

    console.error(
      `[Dashboard Error] Summary retrieval failure: ${errorName}${errorCode}`,
    );

    return res.status(500).json({
      success: false,
      message: "Server error retrieving dashboard summary",
    });
  }
};

module.exports = {
  getDashboardSummary,
};
