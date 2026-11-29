import mongoose from 'mongoose';

// Who changed what in the appraisal module (assignments, designations, settings, published reports).
const appraisalAuditSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now, index: true },
  by: { type: String, default: '' },
  action: { type: String, required: true },
  detail: { type: String, default: '' },
});

export const AppraisalAudit = mongoose.model('AppraisalAudit', appraisalAuditSchema);
