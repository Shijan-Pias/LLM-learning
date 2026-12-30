import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { Chunk } from './models/Chunk.js';
import { ingestDocument } from './ingestText.js';
import { requireAdmin } from './adminAuth.js';

const MAX_BYTES = 200 * 1024;
const ALLOWED_EXT = new Set(['.txt', '.md']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
});

function safeSourceName(originalName) {
  const base = path
    .basename(originalName)
    .replace(/[^\p{L}\p{N}._ -]+/gu, '_')
    .slice(0, 80);
  return `uploads/${base}`;
}

export const adminRouter = express.Router();
adminRouter.use(requireAdmin);

adminRouter.post('/documents', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'file is required (field name: file)' });
    }

    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return res.status(400).json({ error: 'Only .txt and .md files are allowed' });
    }

    const source = safeSourceName(req.file.originalname);
        const result = await ingestDocument(source, req.file.buffer.toString('utf8'), {
      force: req.query.force === '1',
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/documents', async (req, res, next) => {
  try {
    const documents = await Chunk.aggregate([
      { $group: { _id: '$source', chunks: { $sum: 1 }, updatedAt: { $max: '$updatedAt' } } },
      { $project: { _id: 0, source: '$_id', chunks: 1, updatedAt: 1 } },
      { $sort: { source: 1 } },
    ]);
    res.json({ documents });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/documents', async (req, res, next) => {
  try {
    const source = String(req.query.source ?? '');
    if (!source) return res.status(400).json({ error: 'source is required' });

    const result = await Chunk.deleteMany({ source });
    res.json({ deleted: result.deletedCount });
  } catch (err) {
    next(err);
  }
});