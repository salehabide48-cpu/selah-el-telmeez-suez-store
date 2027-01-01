const normalizeArabic = value => String(value ?? "")
  .normalize("NFKC")
  .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
  .replace(/[أإآ]/g, "ا")
  .replace(/ى/g, "ي")
  .replace(/\s+/g, " ")
  .trim()
  .toLocaleLowerCase("ar");

const escapeRegex = value => value.replace(/[.*+?^$()|[\]\\]/g, "\\$&");

export function containsTeacherName(question, names = []) {
  const normalizedQuestion = normalizeArabic(question);
  if (!normalizedQuestion) return false;
  const personalContext = /(مدرس|مدرسة|استاذ|استاذة|حساب|رصيد|مديون|فاتورة|طلاب|تسليم|استلم|مبلغ|عليه|عليها|متبقي|مستحق)/u.test(normalizedQuestion);
  return names.some(rawName => {
    const name = normalizeArabic(rawName);
    if (name.length < 3) return false;
    const phrase = name.split(" ").map(escapeRegex).join("\\s+");
    const fullNamePattern = "(?:^|[^\\p{L}\\p{N}])" + phrase + "(?:$|[^\\p{L}\\p{N}])";
    if (new RegExp(fullNamePattern, "u").test(normalizedQuestion)) return true;
    return name.split(" ").some(token => {
      if (token.length < 3 || token === "صالح") return false;
      if (token.length < 4 && !personalContext) return false;
      const tokenPattern = "(?:^|[^\\p{L}\\p{N}])" + escapeRegex(token) + "(?:$|[^\\p{L}\\p{N}])";
      return new RegExp(tokenPattern, "u").test(normalizedQuestion);
    });
  });
}

export function buildPrimaryDeliverySummary({ importedRowCount = 0, teachers = [], items = [] } = {}) {
  const teacherById = new Map();
  const studentGroups = new Map();
  let totalStudents = 0;
  let missingAdministrationRows = 0;
  let missingGradeGroupRows = 0;
  let missingStudentCountRows = 0;

  for (const teacher of teachers) {
    const administration = String(teacher.administration || "").trim() || "غير محدد";
    const gradeGroup = String(teacher.grade_group || "").trim() || "غير محدد";
    const hasStudentCount = teacher.student_count !== null && teacher.student_count !== undefined && teacher.student_count !== "";
    const students = hasStudentCount ? Math.max(0, Number(teacher.student_count) || 0) : 0;
    if (!String(teacher.administration || "").trim()) missingAdministrationRows += 1;
    if (!String(teacher.grade_group || "").trim()) missingGradeGroupRows += 1;
    if (!hasStudentCount) missingStudentCountRows += 1;
    totalStudents += students;

    const key = administration + " — " + gradeGroup;
    const group = studentGroups.get(key) || { administration, grade_group: gradeGroup, teachers: 0, students: 0 };
    group.teachers += 1;
    group.students += students;
    studentGroups.set(key, group);
    if (teacher.id !== null && teacher.id !== undefined) {
      teacherById.set(String(teacher.id), { administration, grade_group: gradeGroup });
    }
  }

  const deliveryGroups = new Map();
  const deliveredTeacherIds = new Set();
  for (const item of items) {
    const teacher = teacherById.get(String(item.teacher_id));
    const administration = teacher?.administration || "غير محدد";
    const subject = String(item.subject || "غير محدد").trim() || "غير محدد";
    const grade = String(item.grade ?? "غير محدد");
    const key = administration + " — " + subject + " — " + grade;
    const group = deliveryGroups.get(key) || { administration, subject, grade, delivery_records: 0, teacherIds: new Set() };
    group.delivery_records += 1;
    if (item.teacher_id !== null && item.teacher_id !== undefined) {
      group.teacherIds.add(String(item.teacher_id));
      deliveredTeacherIds.add(String(item.teacher_id));
    }
    deliveryGroups.set(key, group);
  }

  const studentsByAdministrationAndGradeGroup = [...studentGroups.values()]
    .sort((a, b) => a.administration.localeCompare(b.administration, "ar") || a.grade_group.localeCompare(b.grade_group, "ar"));
  const deliveriesByAdministrationSubjectGrade = [...deliveryGroups.values()]
    .map(({ teacherIds, ...group }) => ({ ...group, unique_teachers: teacherIds.size }))
    .sort((a, b) => a.administration.localeCompare(b.administration, "ar") || a.subject.localeCompare(b.subject, "ar") || String(a.grade).localeCompare(String(b.grade), "ar"));

  return {
    available: true,
    imported_teacher_rows: Number(importedRowCount) || teachers.length,
    loaded_teacher_rows: teachers.length,
    total_students: totalStudents,
    students_by_administration_and_grade_group: studentsByAdministrationAndGradeGroup,
    recorded_delivery_rows: items.length,
    unique_teachers_with_delivery: deliveredTeacherIds.size,
    deliveries_by_administration_subject_grade: deliveriesByAdministrationSubjectGrade,
    data_quality: {
      missing_administration_rows: missingAdministrationRows,
      missing_grade_group_rows: missingGradeGroupRows,
      missing_student_count_rows: missingStudentCountRows,
    },
  };
}
