import express from "express";
import multer from "multer";
import {
  createAgritechEnquiry,
  getAllAgritechEnquiries,
  updateAgritechEnquiryStatus,
  deleteAgritechEnquiry,
} from "../../controllers/agritech/agritechEnquiryController.js";
import authMiddleware from "../../middlewares/authMiddleware.js";

const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 5 * 1024 * 1024 },
});

export function createAgritechEnquiryRoutes(intake, auth, config) {
  const router = express.Router();
  const canRead = auth?.requirePermission
    ? auth.requirePermission("contact.read")
    : authMiddleware;
  const canUpdate = auth?.requirePermission
    ? auth.requirePermission("contact.update")
    : authMiddleware;

  router.post(
    "/create",
    async (req, res, next) => {
      if (intake) {
        const ticket = req.get("X-Form-Ticket") ?? "";
        if (!intake.timed(req, "contact", ticket, req.get("X-Form-Honeypot"))) {
          return res.sendStatus(204);
        }
        await intake.captcha(req, "contact", req.get("X-Turnstile-Token"));
      }
      return next();
    },
    upload.single("attachment"),
    (req, res) => createAgritechEnquiry(req, res, config)
  );

  router.get("/", canRead, getAllAgritechEnquiries);
  router.put("/:id", canUpdate, updateAgritechEnquiryStatus);
  router.delete("/:id", canUpdate, deleteAgritechEnquiry);

  return router;
}

export default createAgritechEnquiryRoutes();
