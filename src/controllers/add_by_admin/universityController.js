import University from "../../models/add_by_admin/universityModel.js";

/* ===============================
   CREATE UNIVERSITY
================================ */
export const createUniversity = async (req, res) => {
  try {
    const { name, country, state, city, status, created_by } = req.body;

    if (!name || !country || !state || !city || !created_by) {
      return res.status(400).json({
        success: false,
        message: "All required fields must be filled",
      });
    }

    const exists = await University.findOne({ name });
    if (exists) {
      return res.status(409).json({
        success: false,
        message: "University already exists",
      });
    }

    const data = await University.create({
      name,
      country,
      state,
      city,
      status,
      created_by,
      updated_by: created_by,
    });

    res.status(201).json({
      success: true,
      message: "University created successfully",
      data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   GET ALL UNIVERSITIES
================================ */
export const getAllUniversities = async (req, res) => {
  try {
    const data = await University.find().sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   GET UNIVERSITY BY ID
================================ */
export const getUniversityById = async (req, res) => {
  try {
    const data = await University.findById(req.params.id);

    if (!data) {
      return res.status(404).json({
        success: false,
        message: "University not found",
      });
    }

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   UPDATE UNIVERSITY
================================ */
export const updateUniversity = async (req, res) => {
  try {
    const data = await University.findById(req.params.id);

    if (!data) {
      return res.status(404).json({
        success: false,
        message: "University not found",
      });
    }

    data.name = req.body.name ?? data.name;
    data.country = req.body.country ?? data.country;
    data.state = req.body.state ?? data.state;
    data.city = req.body.city ?? data.city;
    data.status = req.body.status ?? data.status;
    data.updated_by = req.body.updated_by ?? data.updated_by;

    await data.save();

    res.status(200).json({
      success: true,
      message: "University updated successfully",
      data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   DELETE UNIVERSITY
================================ */
export const deleteUniversity = async (req, res) => {
  try {
    const data = await University.findByIdAndDelete(req.params.id);

    if (!data) {
      return res.status(404).json({
        success: false,
        message: "University not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "University deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
