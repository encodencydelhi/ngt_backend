import express from "express";
import authMiddleware from "../../middlewares/authMiddleware.js";
import {
  runDiscovery,
  runSingleDiscovery,
  manualDiscovery,
  listQueries,
  createQuery,
  updateQuery,
  deleteQuery,
  getDiscoveryStats,
} from "../../controllers/discoveryController.js";

const router = express.Router();

// Admin-only discovery engine endpoints
router.post("/run", authMiddleware, runDiscovery);
router.post("/run-single", authMiddleware, runSingleDiscovery);
router.get("/manual", manualDiscovery);
router.get("/stats", authMiddleware, getDiscoveryStats);

router.get("/queries", authMiddleware, listQueries);
router.post("/queries", authMiddleware, createQuery);
router.put("/queries/:id", authMiddleware, updateQuery);
router.delete("/queries/:id", authMiddleware, deleteQuery);

export default router;
