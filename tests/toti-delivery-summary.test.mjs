import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPrimaryDeliverySummary, containsTeacherName } from "../supabase/functions/toti-chat/summary.mjs";

const teachers = [
  { id: "teacher-1", teacher_name: "مرفت الشحات", phone: "01011578443", administration: "شمال السويس", grade_group: "عليا", student_count: 30, representative_day: "الأحد", representative_name: "اسم مندوب سري", representative_code: "REP-001", governorate: "السويس", area: "فيصل", center: "عنوان سنتر خاص", tier: "A" },
  { id: "teacher-2", teacher_name: "أمل محسن", phone: "01000000000", administration: "شمال السويس", grade_group: "عليا", student_count: 15, representative_day: "الأحد", representative_name: "اسم مندوب سري", representative_code: "REP-001", governorate: "السويس", area: "فيصل", center: "عنوان سنتر خاص", tier: "A" },
  { id: "teacher-3", teacher_name: "اسم تجريبي", phone: null, administration: "جنوب السويس", grade_group: "تمهيدي", student_count: null, representative_day: "الاثنين", representative_name: "مندوب آخر", representative_code: "REP-002", governorate: "السويس", area: "الجناين", center: "عنوان آخر خاص", tier: "B" },
];
const items = [
  { teacher_id: "teacher-1", subject: "عربي", grade: 1 },
  { teacher_id: "teacher-1", subject: "رياضة", grade: 1 },
  { teacher_id: "teacher-2", subject: "عربي", grade: 2 },
];
const summary = buildPrimaryDeliverySummary({ importedRowCount: 3, teachers, items });
assert.equal(summary.available, true);
assert.equal(summary.imported_teacher_rows, 3);
assert.equal(summary.loaded_teacher_rows, 3);
assert.equal(summary.total_students, 45);
assert.equal(summary.recorded_delivery_rows, 3);
assert.equal(summary.unique_teachers_with_delivery, 2);
assert.equal(summary.data_quality.missing_student_count_rows, 1);
assert.equal(summary.students_by_administration_and_grade_group.find(x => x.administration === "شمال السويس").students, 45);
assert.equal(summary.deliveries_by_administration_subject_grade.length, 3);
assert.equal(summary.route_summary.route_groups, 2);
assert.deepEqual(summary.route_summary.by_day.find(x => x.route_day === "الأحد"), {
  route_day: "الأحد", teachers: 2, students: 45, areas: 1, centers: 1,
});
assert.equal(summary.route_summary.by_day_and_area.find(x => x.area === "فيصل").students, 45);
assert.deepEqual(summary.route_summary.by_area.find(x => x.area === "فيصل").route_days, ["الأحد"]);
assert.equal(summary.route_summary.data_quality.missing_route_day_rows, 0);
assert.equal(summary.route_summary.data_quality.missing_area_rows, 0);

const serialized = JSON.stringify(summary);
for (const privateValue of ["مرفت الشحات", "أمل محسن", "01011578443", "01000000000", "teacher-1", "teacher-2", "اسم مندوب سري", "REP-001", "عنوان سنتر خاص", "عنوان آخر خاص"]) {
  assert.equal(serialized.includes(privateValue), false, "Private teacher data leaked into summary: " + privateValue);
}
assert.equal(containsTeacherName("جهزي كشف مديونية مرفت الشحات", teachers.map(x => x.teacher_name)), true);
assert.equal(containsTeacherName("كم عدد طلاب مرفت", teachers.map(x => x.teacher_name)), true);
assert.equal(containsTeacherName("حللي الطلاب حسب الإدارة والصف", teachers.map(x => x.teacher_name)), false);

const chatSource = readFileSync(new URL("../supabase/functions/toti-chat/index.ts", import.meta.url), "utf8");
const voiceSource = readFileSync(new URL("../supabase/functions/toti-voice/index.ts", import.meta.url), "utf8");
const uiSource = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
assert.match(chatSource, /reserve_toti_gemini_usage/);
assert.match(chatSource, /primary_delivery_teachers/);
assert.match(chatSource, /representative_day,governorate,area,center,tier/);
assert.match(chatSource, /delivery_summary\.route_summary/);
assert.match(chatSource, /containsTeacherName/);
assert.match(voiceSource, /reserve_toti_voice_usage/);
assert.match(voiceSource, /ALLOWED_VOICES = new Set\(\["eg-f3"\]\)/, "Voice quota guard should retain the single approved voice without an obsolete trial gate");
assert.match(uiSource, /}, 1400\)/, "Voice recording should auto-submit after the configured silence window");
console.log("Toti delivery aggregation, teacher privacy, Gemini quota, approved voice, and silence auto-stop guards passed.");
