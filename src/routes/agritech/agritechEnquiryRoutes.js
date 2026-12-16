import express from "express";
import multer from "multer";
import {
  createAgritechEnquiry,
  getAllAgritechEnquiries,
  updateAgritechEnquiryStatus,
  deleteAgritechEnquiry,
} from "../../controllers/agritech/agritechEnquiryController.js";
import authMiddleware from "../../middlewares/authMiddleware.js";

const router = express.Router();
const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.post("/create", upload.single("attachment"), createAgritechEnquiry);
router.get("/", authMiddleware, getAllAgritechEnquiries);
router.put("/:id", authMiddleware, updateAgritechEnquiryStatus);
router.delete("/:id", authMiddleware, deleteAgritechEnquiry);

export default router;
