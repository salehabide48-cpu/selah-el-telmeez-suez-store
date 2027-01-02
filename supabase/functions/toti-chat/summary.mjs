const normalizeArabic = value => String(value ?? "")
  .normalize("NFKC")
  .replace(/[\\u064B-\\u065F\\u0670\\u0640]/g, "")
  .replace(/[أإآ]/g, "ا")
  .replace(/ى/g, "ي")
  .replace(/\\s+/g, " ")
  .trim()
  .toLocaleLowerCase("ar");

const escapeRegex = value => value.replace(/[.*+?^$()|[\\]\\\\]/g, "\\\\$&");

export function containsTeacherName(question, names = []) {
  const normalizedQuestion = normalizeArabic(question);
  if (!normalizedQuestion) return false;
  const personalContext = /(مدرس|مدرسة|استاذ|استاذة|حساب|رصيد|مديون|فاتورة|طلاب|تسليم|استلم|مبلغ|عليه|عليها|متبقي|مستحق)/u.test(normalizedQuestion);
  return names.some(rawName => {
    const name = normalizeArabic(rawName);
    if (name.length < 3) return false;
    const phrase = name.split(" ").map(escapeRegex).join("\\s+");
    const fullNamePattern = "(?:^|[^\\\\p{L}\\\\p{N}])" + phrase + "(?:$|[^\\\\p{L}\\\\p{N}])";
    if (new RegExp(fullNamePattern, "u").test(normalizedQuestion)) return true;
    return name.split(" ").some(token => {
      if (token.length < 3 || token === "صالح") return false;
      if (token.length < 4 && !personalContext) return false;
      const tokenPattern = "(?:^|[^\\\\p{L}\\\\p{N}])" + escapeRegex(token) + "(?:$|[^\\\\p{L}\\\\p{N}])";
      return new RegExp(tokenPattern, "u").test(normalizedQuestion);
    });
  });
}

const clean = value => String(value ?? "").trim();
const sorted = (values, keys) => values.sort((a, b) => {
  for (const key of keys) {
    const result = String(a[key] ?? "").localeCompare(String(b[key] ?? ""), "ar");
    if (result) return result;
  }
  return 0;
});

export function buildPrimaryDeliverySummary({ importedRowCount = 0, teachers = [], items = [] } = {}) {
  const teacherById = new Map();
  const studentGroups = new Map();
  const routeGroups = new Map();
  const routeDayGroups = new Map();
  const routeAreaGroups = new Map();
  let totalStudents = 0;
  let missingAdministrationRows = 0;
  let missingGradeGroupRows = 0;
  let missingStudentCountRows = 0;
  let missingRouteDayRows = 0;
  let missingAreaRows = 0;

  for (const teacher of teachers) {
    const administration = clean(teacher.administration) || "غير محدد";
    const gradeGroup = clean(teacher.grade_group) || "غير محدد";
    const hasStudentCount = teacher.student_count !== null && teacher.student_count !== undefined && teacher.student_count !== "";
    const students = hasStudentCount ? Math.max(0, Number(teacher.student_count) || 0) : 0;
    if (!clean(teacher.administration)) missingAdministrationRows += 1;
    if (!clean(teacher.grade_group)) missingGradeGroupRows += 1;
    if (!hasStudentCount) missingStudentCountRows += 1;
    totalStudents += students;

    const key = administration + " — " + gradeGroup;
    const group = studentGroups.get(key) || { administration, grade_group: gradeGroup, teachers: 0, students: 0 };
    group.teachers += 1;
    group.students += students;
    studentGroups.set(key, group);

    const routeDay = clean(teacher.representative_day) || "غير محدد";
    const governorate = clean(teacher.governorate) || "غير محدد";
    const area = clean(teacher.area) || "غير محدد";
    const tier = clean(teacher.tier) || "غير محدد";
    const center = clean(teacher.center);
    if (!clean(teacher.representative_day)) missingRouteDayRows += 1;
    if (!clean(teacher.area)) missingAreaRows += 1;

    const routeKey = [routeDay, governorate, administration, area, tier].join("|");
    const route = routeGroups.get(routeKey) || {
      route_day: routeDay, governorate, administration, area, tier,
      teachers: 0, students: 0, centerNames: new Set(),
    };
    route.teachers += 1;
    route.students += students;
    if (center) route.centerNames.add(center);
    routeGroups.set(routeKey, route);

    const day = routeDayGroups.get(routeDay) || { route_day: routeDay, teachers: 0, students: 0, areas: new Set(), centerNames: new Set() };
    day.teachers += 1;
    day.students += students;
    if (area !== "غير محدد") day.areas.add([governorate, administration, area].join(" — "));
    if (center) day.centerNames.add(center);
    routeDayGroups.set(routeDay, day);

    const areaKey = [governorate, administration, area, tier].join("|");
    const areaGroup = routeAreaGroups.get(areaKey) || {
      governorate, administration, area, tier, teachers: 0, students: 0,
      routeDays: new Set(), centerNames: new Set(),
    };
    areaGroup.teachers += 1;
    areaGroup.students += students;
    if (routeDay !== "غير محدد") areaGroup.routeDays.add(routeDay);
    if (center) areaGroup.centerNames.add(center);
    routeAreaGroups.set(areaKey, areaGroup);

    if (teacher.id !== null && teacher.id !== undefined) {
      teacherById.set(String(teacher.id), { administration, grade_group: gradeGroup });
    }
  }

  const deliveryGroups = new Map();
  const deliveredTeacherIds = new Set();
  for (const item of items) {
    const teacher = teacherById.get(String(item.teacher_id));
    const administration = teacher?.administration || "غير محدد";
    const subject = clean(item.subject) || "غير محدد";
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

  const studentsByAdministrationAndGradeGroup = sorted([...studentGroups.values()], ["administration", "grade_group"]);
  const deliveriesByAdministrationSubjectGrade = sorted(
    [...deliveryGroups.values()].map(({ teacherIds, ...group }) => ({ ...group, unique_teachers: teacherIds.size })),
    ["administration", "subject", "grade"],
  );
  const routesByDayAndArea = sorted(
    [...routeGroups.values()].map(({ centerNames, ...group }) => ({ ...group, centers: centerNames.size })),
    ["route_day", "governorate", "administration", "area", "tier"],
  );
  const routesByDay = sorted(
    [...routeDayGroups.values()].map(({ areas, centerNames, ...group }) => ({
      ...group, areas: areas.size, centers: centerNames.size,
    })),
    ["route_day"],
  );
  const routesByArea = sorted(
    [...routeAreaGroups.values()].map(({ routeDays, centerNames, ...group }) => ({
      ...group, route_days: [...routeDays].sort((a, b) => a.localeCompare(b, "ar")), centers: centerNames.size,
    })),
    ["governorate", "administration", "area", "tier"],
  );

  return {
    available: true,
    imported_teacher_rows: Number(importedRowCount) || teachers.length,
    loaded_teacher_rows: teachers.length,
    total_students: totalStudents,
    students_by_administration_and_grade_group: studentsByAdministrationAndGradeGroup,
    route_summary: {
      route_groups: routesByDayAndArea.length,
      by_day: routesByDay,
      by_day_and_area: routesByDayAndArea,
      by_area: routesByArea,
      data_quality: {
        missing_route_day_rows: missingRouteDayRows,
        missing_area_rows: missingAreaRows,
      },
    },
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
