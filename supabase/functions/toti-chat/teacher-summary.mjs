export function buildTeacherCoverageSummary(rows) {
  const groups = new Map();
  let reportedStudentCountSum = 0;

  for (const row of rows) {
    const administration = String(row.administration ?? "").trim() || "غير محدد";
    const grade = String(row.grade_group ?? "").trim() || "غير محدد";
    const stage = String(row.stage ?? "").trim() || "غير محدد";
    const studentCount = Math.max(0, Number(row.student_count) || 0);
    const key = JSON.stringify([administration, grade, stage]);
    const group = groups.get(key) ?? {
      administration,
      grade,
      stage,
      teacher_records: 0,
      reported_student_count_sum: 0,
    };
    group.teacher_records += 1;
    group.reported_student_count_sum += studentCount;
    reportedStudentCountSum += studentCount;
    groups.set(key, group);
  }

  const byAdministrationAndGrade = [...groups.values()].sort((a, b) =>
    a.administration.localeCompare(b.administration, "ar") ||
    a.grade.localeCompare(b.grade, "ar") ||
    a.stage.localeCompare(b.stage, "ar")
  );

  return {
    teacher_records: rows.length,
    reported_student_count_sum: reportedStudentCountSum,
    by_administration_and_grade: byAdministrationAndGrade,
  };
}
