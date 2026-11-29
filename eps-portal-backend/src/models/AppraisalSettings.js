import mongoose from 'mongoose';

// One document (key 'settings'): weights, band cut-offs, descriptor cut-offs and the minimum sample.
const appraisalSettingsSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  weights12: { SA: Number, DT: Number },   // Grade 1 and above (Early Years is always SA 100%)
  meeting: Number,                         // student band: this % and above = ME
  exceeding: Number,                       // student band: this % and above = EE
  descMeeting: Number,                     // teacher descriptor: share at ME or above, this % and above = Meeting Expectation
  descExceeding: Number,                   // ... this % and above = Exceeding Expectation
  minSample: Number,                       // fewer student-assessments than this shows "Low sample"
  weights: { SA: Number, DT: Number, IBT: Number },   // old field, no longer used
});

export const AppraisalSettings = mongoose.model('AppraisalSettings', appraisalSettingsSchema);
