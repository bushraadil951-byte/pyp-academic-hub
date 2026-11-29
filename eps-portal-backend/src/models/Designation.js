import mongoose from 'mongoose';

// Master list of designations (labels such as Subject Teacher, HRT, GLC). A label never assigns a subject, grade or section.
const designationSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  active: { type: Boolean, default: true },
}, { timestamps: { createdAt: 'created', updatedAt: false } });
designationSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const DEFAULT_DESIGNATIONS = ['Subject Teacher', 'HRT', 'GLC', 'Science Coordinator', 'Maths Coordinator', 'English Coordinator', 'Head of Department'];
export const Designation = mongoose.model('Designation', designationSchema);
