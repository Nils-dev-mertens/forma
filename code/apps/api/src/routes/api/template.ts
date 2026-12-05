import { generateRandomName } from "@repo/auth";
import { getTemplateFields } from "@repo/generation";
import { logger } from "@repo/logger";
import { deleteTempFile, getTemplate, saveTemplate } from "@repo/storage";
import { Router } from "express";
import { readFile } from "fs/promises";
import multer from "multer";
import path from "path";
import { createTemplate, getTemplateById, getTemplateByName, getTemplatesByUserId, updateTemplate } from "@repo/db";
import { validateHtml } from "../../utils/html-validation";

const router: Router = Router();

const tempDir = path.resolve(process.cwd(), "../../local-blob-storage/temp");

/**
 * @openapi
 * /api/template:
 *   get:
 *     summary: List templates
 *     description: List all templates owned by the authenticated user.
 *     tags: [Templates]
 *     security:
 *       - apiKey: []
 *     responses:
 *       200:
 *         description: Templates listed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 templates:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: integer }
 *                       userId: { type: integer }
 *                       name: { type: string }
 *                       content: { type: string }
 *                       createdAt: { type: string, format: date-time }
 *                       updatedAt: { type: string, format: date-time }
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Failed to list templates
 */
router.get("/", async (req, res) => {
  try {
    const userId = res.locals.user?.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const templates = await getTemplatesByUserId(userId);
    return res.json({ success: true, templates });
  } catch (error) {
    logger.error({ error: error as Error });
    res.status(500).json({ error: "Failed to list templates" });
  }
});

const upload = multer({
    dest: tempDir,
});

/**
 * @openapi
 * /api/template/upload:
 *   post:
 *     summary: Upload a template
 *     description: Upload a template file that will be associated with the authenticated user.
 *     tags: [Templates]
 *     security:
 *       - apiKey: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               template:
 *                 type: string
 *                 format: binary
 *                 description: Template file to upload (HTML format recommended)
 *     responses:
 *       200:
 *         description: Template upload result with extracted fields
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "Template uploaded"
 *                 filename:
 *                   type: string
 *                   example: "abc123def456.html"
 *                 fields:
 *                   type: array
 *                   items:
 *                     type: string
 *                   example: ["title", "description", "imageUrl"]
 *       400:
 *         description: No file uploaded
 *       401:
 *         description: Unauthorized - missing or invalid API key
 *       500:
 *         description: Failed to upload template
 */
router.post("/upload", upload.single("template"), async (req, res) => {
    try {
        if (!req.file) {
            res.status(400).send("No file uploaded");
            return;
        }

        const userId = res.locals.user?.id;
        if (!userId) {
            res.status(401).send("Unauthorized");
            return;
        }

        const newTemplateName: string = generateRandomName({
            length: 12,
            endsWith: ".html",
        });

        const oldPath = req.file.path;

        const htmlContent = await readFile(oldPath, "utf8");

        await saveTemplate(newTemplateName, htmlContent);
        await deleteTempFile(req.file.filename);

        // Store template in database with user ownership
        await createTemplate(userId, newTemplateName, htmlContent);

        const fields = getTemplateFields(htmlContent);

        res.json({
            message: "Template uploaded",
            filename: newTemplateName,
            fields,
        });
    } catch (error) {
        logger.error({ error: error as Error });
        res.status(500).json({
            error: "Failed to upload template",
        });
    }
});

/**
 * @openapi
 * /api/template/{id}:
 *   put:
 *     summary: Update a template's HTML content
 *     description: Replace the HTML content of a template owned by the authenticated user (e.g. after manual edits in the Studio). The content is validated like AI-generated HTML.
 *     tags: [Templates]
 *     security:
 *       - apiKey: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Template id
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content]
 *             properties:
 *               content: { type: string, description: "New HTML content for the template" }
 *     responses:
 *       200:
 *         description: Template updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 template:
 *                   type: object
 *                   properties:
 *                     id: { type: integer }
 *                     name: { type: string }
 *                     content: { type: string }
 *       400:
 *         description: Missing content or HTML validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - you don't own this template
 *       404:
 *         description: Template not found
 *       500:
 *         description: Failed to update template
 */
router.put("/:id", async (req, res) => {
  try {
    const userId = res.locals.user?.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid template id" });
    }

    const content = (req.body as { content?: unknown })?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      return res.status(400).json({ error: "content is required" });
    }

    const existing = await getTemplateById(id);
    if (!existing) {
      return res.status(404).json({ error: "Template not found" });
    }
    if (existing.userId !== userId) {
      return res.status(403).json({ error: "You don't have access to this template" });
    }

    const validation = validateHtml(content);
    if (!validation.valid) {
      return res.status(400).json({
        error: "HTML validation failed",
        details: validation.errors,
      });
    }

    await saveTemplate(existing.name, content);
    const template = await updateTemplate(id, content);

    return res.json({ success: true, template });
  } catch (error) {
    logger.error({ error: error as Error });
    return res.status(500).json({ error: "Failed to update template" });
  }
});

/**
 * @openapi
 * /api/template/fields/{template}:
 *   get:
 *     summary: Get template fields
 *     description: Retrieve the extractable fields from a template file. Only returns fields for templates owned by the authenticated user.
 *     tags: [Templates]
 *     security:
 *       - apiKey: []
 *     parameters:
 *       - in: path
 *         name: template
 *         required: true
 *         schema:
 *           type: string
 *           example: "abc123def456.html"
 *         description: Template file name to fetch fields for
 *     responses:
 *       200:
 *         description: Template fields retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 fields:
 *                   type: array
 *                   items:
 *                     type: string
 *                   example: ["title", "description", "imageUrl"]
 *       400:
 *         description: Template not found or bad request
 *       401:
 *         description: Unauthorized - missing or invalid API key
 *       403:
 *         description: Forbidden - you don't have access to this template
 *       500:
 *         description: Failed to retrieve template fields
 */
router.get("/fields/:template", async (req, res) => {
    try {
        const templatename = req.params.template as string;
        const userId = res.locals.user?.id;
        
        if (!userId) {
            return res.status(401).send("Unauthorized");
        }
        
        // Check if user owns this template
        const templateRecord = await getTemplateByName(userId, templatename);
        if (!templateRecord) {
            return res.status(403).send({ message: "Access denied or template not found" });
        }
        
        const htmlContent = await getTemplate(
            templatename.split(".")[1]?.toLocaleLowerCase() == "html"
                ? templatename
                : `${templatename}.html`,
        );
        
        if (htmlContent == null) {
            return res
                .status(400)
                .send({ message: `${templatename} not found` });
        }
        
        const fields = getTemplateFields(htmlContent);
        res.send({ fields });
    } catch (error) {
        logger.error({ error: error as Error });
        res.status(500).json({
            error: "Failed to upload template",
        });
    }
});

export default router;