-- Attendance lock: the people who alone change the attendance of a department's people (empty = as before).
ALTER TABLE "Department" ADD COLUMN     "attendanceEditorIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
