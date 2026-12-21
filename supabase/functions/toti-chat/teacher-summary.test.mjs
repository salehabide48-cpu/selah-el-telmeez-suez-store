import test from "node:test";
import assert from "node:assert/strict";
import { buildTeacherCoverageSummary } from "./teacher-summary.mjs";

test("aggregates only counts by administration, grade and stage", () => {
  const result = buildTeacherCoverageSummary([
    { administration: "شمال السويس", grade_group: "عليا", stage: "الابتدائية", student_count: 200, teacher_name: "private", phone: "01000000000" },
    { administration: "شمال السويس", grade_group: "عليا", stage: "الابتدائية", student_count: 180, teacher_name: "private2", phone: "01000000001" },
    { administration: "جنوب السويس", grade_group: "تمهيدي", stage: "الابتدائية", student_count: 150 },
  ]);
  assert.equal(result.teacher_records, 3);
  assert.equal(result.reported_student_count_sum, 530);
  assert.equal(result.by_administration_and_grade.length, 2);
  assert.deepEqual(
    result.by_administration_and_grade.find(x => x.administration === "شمال السويس"),
    { administration: "شمال السويس", grade: "عليا", stage: "الابتدائية", teacher_records: 2, reported_student_count_sum: 380 }
  );
  assert.equal(JSON.stringify(result).includes("private"), false);
  assert.equal(JSON.stringify(result).includes("01000000000"), false);
});

test("preserves unusual source grade labels without silently normalizing them", () => {
  const result = buildTeacherCoverageSummary([
    { administration: "جنوب السويس", grade_group: "تأسيس", stage: "الابتدائية", student_count: 151 },
    { administration: "جنوب السويس", grade_group: "الابتدائية", stage: "الابتدائية", student_count: 20 },
  ]);
  assert.deepEqual(result.by_administration_and_grade.map(x => x.grade).sort(), ["الابتدائية", "تأسيس"]);
});
