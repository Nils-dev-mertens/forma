import { Router } from "express"
import { logger } from "@repo/logger"
import {
  getAllUsers,
  getUserById,
  getUserByUsername,
  getUserByEmail,
  createUser,
  getProfileByUserId,
  getProfilesByUserIds,
  updateProfile,
  type User,
  type Profile,
  decodeProfileBrandColors,
  decodeProfileSocialLinks,
  decodeProfileCustomData,
  decodeProfileBrandTones,
  decodeProfileTargetAudience,
  decodeProfileValueProps,
  PALETTE_TYPES,
  MAX_BRAND_DESCRIPTION_LENGTH,
  MAX_VALUE_PROPS,
  type PaletteType,
} from "@repo/db"
import { hashPassword } from "@repo/auth"
import { saveProfileLogo, deleteProfileLogo, getProfileLogo } from "@repo/storage"
import { maxImageBytes, nodeEnv } from "../../config"
import multer from "multer"
import { BrandScrapeError, downloadRemoteImage, scrapeBrandProfile } from "../../services/brandScrape"
import { extractLogoPalette } from "../../services/logoPalette"
import { normalizeWebsiteUrl } from "../../services/brandScrapeUtils"
import { imageSize } from "image-size"

const router: Router = Router()

const MIN_LOGO_DIMENSION = 128

const ALLOWED_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/avif",
]

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxImageBytes },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error(`Unsupported image type: ${file.mimetype}`))
    }
  },
})

function imageDimensions(buffer: Buffer): { width: number; height: number } | null {
  try {
    const size = imageSize(buffer)
    if (!size.width || !size.height) return null
    return { width: size.width, height: size.height }
  } catch {
    return null
  }
}

/**
 * Build a response-safe profile object from a DB profile row.
 */
function formatProfile(profile: Profile | null) {
  if (!profile) return null
  return {
    displayName: profile.displayName,
    tagline: profile.tagline,
    industry: profile.industry,
    brandDescription: profile.brandDescription,
    brandTones: decodeProfileBrandTones(profile),
    targetAudience: decodeProfileTargetAudience(profile),
    valueProps: decodeProfileValueProps(profile),
    paletteType: profile.paletteType,
    brandColors: decodeProfileBrandColors(profile),
    logo: profile.logo,
    socialLinks: decodeProfileSocialLinks(profile),
    customData: decodeProfileCustomData(profile),
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  }
}

/**
 * Format a user plus their identity profile for API responses.
 */
async function formatUserWithProfile(user: User) {
  const profile = await getProfileByUserId(user.id)
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    profile: formatProfile(profile),
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isJsonSafe(value: unknown, depth = 0): boolean {
  if (depth > 10) return false
  if (value === null) return true
  const type = typeof value
  if (type === "string" || type === "number" || type === "boolean") return true
  if (Array.isArray(value)) {
    return value.every((item) => isJsonSafe(item, depth + 1))
  }
  if (type === "object") {
    return Object.values(value as Record<string, unknown>).every((item) =>
      isJsonSafe(item, depth + 1),
    )
  }
  return false
}

function validateStringField(
  name: string,
  value: unknown,
): { ok: boolean; error?: string } {
  if (typeof value !== "string") {
    return { ok: false, error: `${name} must be a string` }
  }
  return { ok: true }
}

function validateStringMap(
  name: string,
  value: unknown,
): { ok: boolean; error?: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: `${name} must be an object` }
  }
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string") {
      return { ok: false, error: `${name}.${key} must be a string` }
    }
  }
  return { ok: true }
}

function validateStringList(
  name: string,
  value: unknown,
  maxItems: number,
): { ok: boolean; error?: string } {
  if (!Array.isArray(value)) {
    return { ok: false, error: `${name} must be an array of strings` }
  }
  if (value.length > maxItems) {
    return { ok: false, error: `${name} can have at most ${maxItems} entries` }
  }
  for (const entry of value) {
    if (typeof entry !== "string") {
      return { ok: false, error: `${name} must only contain strings` }
    }
    if (entry.trim() === "") {
      return { ok: false, error: `${name} entries cannot be empty` }
    }
  }
  return { ok: true }
}

function validateCustomDataShape(
  value: unknown,
): { ok: boolean; error?: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: "customData must be an object" }
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!isJsonSafe(entry)) {
      return {
        ok: false,
        error: `customData.${key} must be JSON-serializable (string, number, boolean, null, or nested objects/arrays)`,
      }
    }
  }
  return { ok: true }
}

/**
 * @openapi
 * /api/users:
 *   get:
 *     summary: Get all users
 *     description: Retrieve a list of all users in the system. Requires authentication.
 *     tags: [Users]
 *     security:
 *       - apiKey: []
 *     responses:
 *       200:
 *         description: List of users retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 users:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: integer
 *                         example: 1
 *                       username:
 *                         type: string
 *                         example: "john_doe"
 *                       email:
 *                         type: string
 *                         example: "john@example.com"
 *                       createdAt:
 *                         type: string
 *                         format: date-time
 *                         example: "2023-01-01T00:00:00Z"
 *                       updatedAt:
 *                         type: string
 *                         format: date-time
 *                         example: "2023-01-01T00:00:00Z"
 *                       profile:
 *                         type: object
 *                         nullable: true
 *                         properties:
 *                           displayName: { type: string, nullable: true }
 *                           tagline: { type: string, nullable: true }
 *                           brandColors: { type: object }
 *                           logo: { type: string, nullable: true }
 *                           socialLinks: { type: object }
 *                           customData: { type: object }
 *                           createdAt: { type: string, format: date-time }
 *                           updatedAt: { type: string, format: date-time }
 *                 count:
 *                   type: integer
 *                   example: 1
 *       403:
 *         description: Forbidden - requires authentication
 *       500:
 *         description: Failed to retrieve users
 */
router.get("/", async (req, res) => {
  try {
    // In a real implementation, this would require proper authentication
    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Listing users requires authentication in production"
      })
    }

    const allUsers = await getAllUsers()
    const profilesById = await getProfilesByUserIds(allUsers.map((user) => user.id))
    const usersWithProfile = allUsers.map((user) => ({
      id: user.id,
      username: user.username,
      email: user.email,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      profile: formatProfile(profilesById.get(user.id) ?? null),
    }))

    return res.json({
      success: true,
      users: usersWithProfile,
      count: usersWithProfile.length
    })

  } catch (error) {
    logger.error({
      message: "Failed to retrieve users",
      error: error
    })
    return res.status(500).json({
      error: "Failed to retrieve users"
    })
  }
})

/**
 * @openapi
 * /api/users/{userId}:
 *   get:
 *     summary: Get a specific user
 *     description: Retrieve information about a specific user by their ID. Requires authentication.
 *     security:
 *       - apiKey: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *           example: 1
 *         description: The ID of the user to retrieve
 *     responses:
 *       200:
 *         description: User information retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 user:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: integer
 *                       example: 1
 *                     username:
 *                       type: string
 *                       example: "john_doe"
 *                     email:
 *                       type: string
 *                       example: "john@example.com"
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2023-01-01T00:00:00Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2023-01-01T00:00:00Z"
 *                     profile:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         displayName: { type: string, nullable: true }
 *                         tagline: { type: string, nullable: true }
 *                         brandColors: { type: object }
 *                         logo: { type: string, nullable: true }
 *                         socialLinks: { type: object }
 *                         customData: { type: object }
 *                         createdAt: { type: string, format: date-time }
 *                         updatedAt: { type: string, format: date-time }
 *       400:
 *         description: Invalid user ID
 *       403:
 *         description: Forbidden - requires authentication
 *       404:
 *         description: User not found
 *       500:
 *         description: Failed to retrieve user
 */
router.get("/:userId", async (req, res) => {
  try {
    const userId = parseInt(req.params.userId)

    if (isNaN(userId)) {
      return res.status(400).json({
        error: "Invalid user ID"
      })
    }

    // In a real implementation, this would require proper authentication
    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Viewing user information requires authentication in production"
      })
    }

    const user = await getUserById(userId)

    if (!user) {
      return res.status(404).json({
        error: "User not found"
      })
    }

    return res.json({
      success: true,
      user: await formatUserWithProfile(user)
    })

  } catch (error) {
    logger.error({
      message: "Failed to retrieve user",
      error: error
    })
    return res.status(500).json({
      error: "Failed to retrieve user"
    })
  }
})

/**
 * @openapi
 * /api/users:
 *   post:
 *     summary: Create a new user
 *     description: Create a new user in the system. Requires authentication in production.
 *     security:
 *       - apiKey: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - email
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *                 example: "john_doe"
 *                 description: The username for the new user (must be unique)
 *               email:
 *                 type: string
 *                 example: "john@example.com"
 *                 description: The email address for the new user (must be unique)
 *               password:
 *                 type: string
 *                 example: "securePassword123"
 *                 description: The password for the new user (will be hashed)
 *     responses:
 *       201:
 *         description: User created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 user:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: integer
 *                       example: 1
 *                     username:
 *                       type: string
 *                       example: "john_doe"
 *                     email:
 *                       type: string
 *                       example: "john@example.com"
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2023-01-01T00:00:00Z"
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *                       example: "2023-01-01T00:00:00Z"
 *                     profile:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         displayName: { type: string, nullable: true }
 *                         tagline: { type: string, nullable: true }
 *                         brandColors: { type: object }
 *                         logo: { type: string, nullable: true }
 *                         socialLinks: { type: object }
 *                         customData: { type: object }
 *                         createdAt: { type: string, format: date-time }
 *                         updatedAt: { type: string, format: date-time }
 *                 message:
 *                   type: string
 *                   example: "User created successfully"
 *       400:
 *         description: Username is required or username already exists
 *       403:
 *         description: Forbidden - creating users requires authentication in production
 *       500:
 *         description: Failed to create user
 */
router.post("/", async (req, res) => {
  try {
    const { username, email, password } = req.body

    if (!username || typeof username !== "string" || username.trim() === "") {
      return res.status(400).json({
        error: "Username is required and must be a non-empty string"
      })
    }

    if (!email || typeof email !== "string" || email.trim() === "") {
      return res.status(400).json({
        error: "Email is required and must be a non-empty string"
      })
    }

    if (!password || typeof password !== "string" || password.trim() === "") {
      return res.status(400).json({
        error: "Password is required and must be a non-empty string"
      })
    }

    // In a real implementation, this would require proper authentication
    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Creating users requires authentication in production"
      })
    }

    // Check if username or email already exists
    const existingUser = await getUserByUsername(username)
    if (existingUser) {
      return res.status(400).json({
        error: "Username already exists"
      })
    }

    const existingEmail = await getUserByEmail(email)
    if (existingEmail) {
      return res.status(400).json({
        error: "Email already exists"
      })
    }

    // Hash the password using the auth package
    const passwordHash = await hashPassword(password)

    // Create new user
    const newUser = await createUser(username, email, passwordHash)

    if (!newUser) {
      return res.status(500).json({
        error: "Failed to create user"
      })
    }

    logger.info({
      message: "User created successfully",
      userId: newUser.id,
      username: newUser.username
    })

    return res.status(201).json({
      success: true,
      user: await formatUserWithProfile(newUser),
      message: "User created successfully"
    })

  } catch (error) {
    logger.error({
      message: "Failed to create user",
      error: error
    })
    return res.status(500).json({
      error: "Failed to create user"
    })
  }
})

/**
 * @openapi
 * /api/users/{userId}/profile:
 *   patch:
 *     summary: Update a user's identity profile
 *     description: Update brand/identity profile fields for a user.
 *     tags: [Users]
 *     security:
 *       - apiKey: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *           example: 1
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               displayName:
 *                 type: string
 *               tagline:
 *                 type: string
 *               industry:
 *                 type: string
 *               brandDescription:
 *                 type: string
 *               brandTones:
 *                 type: array
 *                 items: { type: string }
 *               targetAudience:
 *                 type: array
 *                 items: { type: string }
 *               valueProps:
 *                 type: array
 *                 items: { type: string }
 *               paletteType:
 *                 type: string
 *                 enum: [complementary, analogous, monochromatic, triadic, tetradic, split-complementary, custom]
 *               brandColors:
 *                 type: object
 *               socialLinks:
 *                 type: object
 *               customData:
 *                 type: object
 *     responses:
 *       200:
 *         description: Profile updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 user:
 *                   type: object
 *                   properties:
 *                     id: { type: integer }
 *                     username: { type: string }
 *                     email: { type: string }
 *                     profile:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         displayName: { type: string, nullable: true }
 *                         tagline: { type: string, nullable: true }
 *                         brandColors: { type: object }
 *                         logo: { type: string, nullable: true }
 *                         socialLinks: { type: object }
 *                         customData: { type: object }
 *       400:
 *         description: Invalid user ID or request body
 *       404:
 *         description: User not found
 *       500:
 *         description: Failed to update profile
 */
router.patch("/:userId/profile", async (req, res) => {
  try {
    const userId = parseInt(req.params.userId)

    if (isNaN(userId)) {
      return res.status(400).json({ error: "Invalid user ID" })
    }

    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Updating profiles requires authentication in production",
      })
    }

    const user = await getUserById(userId)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    const {
      displayName,
      tagline,
      industry,
      brandDescription,
      brandTones,
      targetAudience,
      valueProps,
      paletteType,
      brandColors,
      socialLinks,
      customData,
    } = req.body ?? {}

    if (displayName !== undefined) {
      const check = validateStringField("displayName", displayName)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (tagline !== undefined) {
      const check = validateStringField("tagline", tagline)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (industry !== undefined) {
      const check = validateStringField("industry", industry)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (brandDescription !== undefined) {
      const check = validateStringField("brandDescription", brandDescription)
      if (!check.ok) return res.status(400).json({ error: check.error })
      if (brandDescription.length > MAX_BRAND_DESCRIPTION_LENGTH) {
        return res.status(400).json({
          error: `brandDescription must be at most ${MAX_BRAND_DESCRIPTION_LENGTH} characters`,
        })
      }
    }
    if (brandTones !== undefined) {
      const check = validateStringList("brandTones", brandTones, 12)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (targetAudience !== undefined) {
      const check = validateStringList("targetAudience", targetAudience, 20)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (valueProps !== undefined) {
      const check = validateStringList("valueProps", valueProps, MAX_VALUE_PROPS)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (paletteType !== undefined) {
      const check = validateStringField("paletteType", paletteType)
      if (!check.ok) return res.status(400).json({ error: check.error })
      if (!PALETTE_TYPES.includes(paletteType as PaletteType)) {
        return res.status(400).json({
          error: `paletteType must be one of: ${PALETTE_TYPES.join(", ")}`,
        })
      }
    }
    if (brandColors !== undefined) {
      const check = validateStringMap("brandColors", brandColors)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (socialLinks !== undefined) {
      const check = validateStringMap("socialLinks", socialLinks)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
    if (customData !== undefined) {
      const check = validateCustomDataShape(customData)
      if (!check.ok) return res.status(400).json({ error: check.error })
    }

    const updates: Parameters<typeof updateProfile>[1] = {}
    if (displayName !== undefined) updates.displayName = displayName
    if (tagline !== undefined) updates.tagline = tagline
    if (industry !== undefined) updates.industry = industry
    if (brandDescription !== undefined) updates.brandDescription = brandDescription
    if (brandTones !== undefined) updates.brandTones = brandTones
    if (targetAudience !== undefined) updates.targetAudience = targetAudience
    if (valueProps !== undefined) updates.valueProps = valueProps
    if (paletteType !== undefined) updates.paletteType = paletteType as PaletteType
    if (brandColors !== undefined) updates.brandColors = brandColors
    if (socialLinks !== undefined) updates.socialLinks = socialLinks
    if (customData !== undefined) updates.customData = customData

    const updated = await updateProfile(userId, updates)
    if (!updated) {
      return res.status(500).json({ error: "Failed to update profile" })
    }

    return res.json({
      success: true,
      user: await formatUserWithProfile(user),
    })
  } catch (error) {
    logger.error({
      message: "Failed to update profile",
      error: error,
    })
    return res.status(500).json({
      error: "Failed to update profile",
    })
  }
})

/**
 * @openapi
 * /api/users/{userId}/profile/logo:
 *   post:
 *     summary: Upload a profile logo
 *     description: Upload a logo image for the user's identity profile.
 *     tags: [Users]
 *     security:
 *       - apiKey: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *           example: 1
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               logo:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Logo uploaded successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 user:
 *                   type: object
 *                   properties:
 *                     id: { type: integer }
 *                     username: { type: string }
 *                     email: { type: string }
 *                     profile:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         displayName: { type: string, nullable: true }
 *                         tagline: { type: string, nullable: true }
 *                         brandColors: { type: object }
 *                         logo: { type: string, nullable: true }
 *                         socialLinks: { type: object }
 *                         customData: { type: object }
 *       400:
 *         description: Invalid user ID or missing logo
 *       404:
 *         description: User not found
 *       500:
 *         description: Failed to upload logo
 */
router.post(
  "/:userId/profile/logo",
  upload.single("logo"),
  async (req, res) => {
    try {
      const rawUserId = req.params.userId
      if (typeof rawUserId !== "string") {
        return res.status(400).json({ error: "Invalid user ID" })
      }
      const userId = parseInt(rawUserId, 10)

      if (isNaN(userId)) {
        return res.status(400).json({ error: "Invalid user ID" })
      }

      if (nodeEnv !== "development") {
        return res.status(403).json({
          error: "Uploading logos requires authentication in production",
        })
      }

      const user = await getUserById(userId)
      if (!user) {
        return res.status(404).json({ error: "User not found" })
      }

      if (!req.file) {
        return res.status(400).json({ error: "Logo file is required" })
      }

      const profile = await getProfileByUserId(userId)
      const oldLogo = profile?.logo ?? null

      const logoPath = await saveProfileLogo(
        userId,
        req.file.buffer,
        req.file.originalname,
      )

      // Remove old logo file if present
      if (oldLogo) {
        try {
          await deleteProfileLogo(oldLogo)
        } catch (error) {
          logger.warn({
            message: "Failed to delete old profile logo",
            logo: oldLogo,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }

      const updated = await updateProfile(userId, { logo: logoPath })
      if (!updated) {
        return res.status(500).json({ error: "Failed to update profile logo" })
      }

      return res.json({
        success: true,
        user: await formatUserWithProfile(user),
      })
    } catch (error) {
      logger.error({
        message: "Failed to upload profile logo",
        error: error,
      })
      return res.status(500).json({
        error: "Failed to upload profile logo",
      })
    }
  },
)

/**
 * @openapi
 * /api/users/{userId}/profile/scrape:
 *   post:
 *     summary: Scrape a website to pre-fill the brand profile
 *     description: Fetches the homepage for the given URL and extracts metadata, brand colors, social links, and structured data. Nothing is persisted; the caller reviews the result and saves it through the profile update endpoint.
 *     tags: [Users]
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [url]
 *             properties:
 *               url:
 *                 type: string
 *                 example: "https://example.com"
 *     responses:
 *       200:
 *         description: Scraped brand data
 *       400:
 *         description: Invalid URL or unreachable website
 *       404:
 *         description: User not found
 *       408:
 *         description: Website timed out
 */
router.post("/:userId/profile/scrape", async (req, res) => {
  try {
    const userId = parseInt(req.params.userId)

    if (isNaN(userId)) {
      return res.status(400).json({ error: "Invalid user ID" })
    }

    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Scraping websites requires authentication in production",
      })
    }

    const user = await getUserById(userId)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    const rawUrl = req.body?.url
    if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
      return res.status(400).json({ error: "url is required" })
    }

    const normalizedUrl = normalizeWebsiteUrl(rawUrl)
    if (!normalizedUrl) {
      return res.status(400).json({
        error: "Enter a valid website URL, e.g. https://example.com",
      })
    }

    const scrape = await scrapeBrandProfile(normalizedUrl)
    return res.json({ success: true, scrape })
  } catch (error) {
    if (error instanceof BrandScrapeError) {
      return res.status(error.status).json({ error: error.message })
    }
    logger.error({
      message: "Failed to scrape website",
      error: error,
    })
    return res.status(500).json({ error: "Failed to analyse the website" })
  }
})

/**
 * @openapi
 * /api/users/{userId}/profile/logo/from-url:
 *   post:
 *     summary: Import a profile logo from a remote URL
 *     description: Downloads the given image, stores it locally, and sets it as the profile logo.
 *     tags: [Users]
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [url]
 *             properties:
 *               url:
 *                 type: string
 *     responses:
 *       200:
 *         description: Logo imported
 *       400:
 *         description: Invalid or unsupported image URL
 *       404:
 *         description: User not found
 */
router.post("/:userId/profile/logo/from-url", async (req, res) => {
  try {
    const userId = parseInt(req.params.userId)

    if (isNaN(userId)) {
      return res.status(400).json({ error: "Invalid user ID" })
    }

    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Importing logos requires authentication in production",
      })
    }

    const user = await getUserById(userId)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    const rawUrl = req.body?.url
    if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
      return res.status(400).json({ error: "url is required" })
    }

    const image = await downloadRemoteImage(rawUrl.trim(), maxImageBytes)
    const warnings: string[] = []
    const dimensions = imageDimensions(image.buffer)
    if (
      dimensions &&
      (dimensions.width < MIN_LOGO_DIMENSION || dimensions.height < MIN_LOGO_DIMENSION)
    ) {
      warnings.push(
        `Imported logo is low resolution (${dimensions.width}\u00d7${dimensions.height}px)`,
      )
    }

    const profile = await getProfileByUserId(userId)
    const previousLogo = profile?.logo ?? null
    const logoPath = await saveProfileLogo(userId, image.buffer, image.filename)

    if (previousLogo) {
      try {
        await deleteProfileLogo(previousLogo)
      } catch (error) {
        logger.warn({
          message: "Failed to delete old profile logo",
          logo: previousLogo,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    const updated = await updateProfile(userId, { logo: logoPath })
    if (!updated) {
      return res.status(500).json({ error: "Failed to update profile logo" })
    }

    return res.json({
      success: true,
      warnings,
      user: await formatUserWithProfile(user),
    })
  } catch (error) {
    if (error instanceof BrandScrapeError) {
      return res.status(error.status).json({ error: error.message })
    }
    logger.error({
      message: "Failed to import profile logo",
      error: error,
    })
    return res.status(500).json({ error: "Failed to import the logo" })
  }
})

/**
 * @openapi
 * /api/users/{userId}/profile/palette/from-logo:
 *   post:
 *     summary: Suggest palette colors from the stored logo
 *     description: Extracts dominant colors from the profile logo (PNG or SVG) so they can seed the brand palette.
 *     tags: [Users]
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Extracted colors plus warnings
 *       400:
 *         description: No logo uploaded
 *       404:
 *         description: User or logo file not found
 */
router.post("/:userId/profile/palette/from-logo", async (req, res) => {
  try {
    const userId = parseInt(req.params.userId)

    if (isNaN(userId)) {
      return res.status(400).json({ error: "Invalid user ID" })
    }

    if (nodeEnv !== "development") {
      return res.status(403).json({
        error: "Extracting palette colors requires authentication in production",
      })
    }

    const user = await getUserById(userId)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    const profile = await getProfileByUserId(userId)
    if (!profile?.logo) {
      return res.status(400).json({ error: "Upload a logo first" })
    }

    const buffer = await getProfileLogo(profile.logo)
    if (!buffer) {
      return res.status(404).json({ error: "Logo file not found" })
    }

    const palette = extractLogoPalette(buffer)
    return res.json({ success: true, ...palette })
  } catch (error) {
    logger.error({
      message: "Failed to extract palette from logo",
      error: error,
    })
    return res.status(500).json({ error: "Failed to extract palette colors" })
  }
})

export default router
