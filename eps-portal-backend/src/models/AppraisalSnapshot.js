import mongoose from 'mongoose';

// A published appraisal report: the figures, the settings used and the date, so later changes to marks or weights
// never silently alter an appraisal that has been published.
const appraisalSnapshotSchema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  academicYear: { type: String, required: true },
  publishedAt: { type: Date, default: Date.now },
  publishedBy: { type: String, default: '' },
  settings: { type: mongoose.Schema.Types.Mixed },
  report: { type: mongoose.Schema.Types.Mixed },
});

export const AppraisalSnapshot = mongoose.model('AppraisalSnapshot', appraisalSnapshotSchema);
