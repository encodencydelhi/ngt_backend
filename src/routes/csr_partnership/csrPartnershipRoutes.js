import express from "express";
import {
  createCsrPartnership,
  getAllCsrPartnerships,
  getCsrPartnershipById,
  updateCsrPartnershipStatus,
  deleteCsrPartnership,
} from "../../controllers/csr_partnership/csrPartnershipController.js";
import authMiddleware from "../../middlewares/authMiddleware.js";

const router = express.Router();

router.post("/create", createCsrPartnership);
router.get("/", authMiddleware, getAllCsrPartnerships);
router.get("/:id", authMiddleware, getCsrPartnershipById);
router.put("/:id", authMiddleware, updateCsrPartnershipStatus);
router.delete("/:id", authMiddleware, deleteCsrPartnership);

export default router;
