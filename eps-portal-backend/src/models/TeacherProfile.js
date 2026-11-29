import mongoose from 'mongoose';

// Extra appraisal details for a teacher account: staff code, active status and designations (a plain many-to-many link).
const teacherProfileSchema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  staffCode: { type: String, default: '', trim: true },
  active: { type: Boolean, default: true },
  designations: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Designation' }],
});

export const TeacherProfile = mongoose.model('TeacherProfile', teacherProfileSchema);
