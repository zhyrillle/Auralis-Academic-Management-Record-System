const db = require("../config/db");
const { decryptLrn } = require("../utils/encryption");

const SUBJECT_DEFINITIONS = [
  { key: "filipino", code: "FIL", label: "Filipino", aliases: ["FIL", "FILIPINO"] },
  { key: "english", code: "ENG", label: "English", aliases: ["ENG", "ENGLISH"] },
  { key: "mathematics", code: "MATH", label: "Mathematics", aliases: ["MATH", "MATHEMATICS"] },
  { key: "science", code: "SCI", label: "Science", aliases: ["SCI", "SCIENCE"] },
  { key: "ap", code: "AP", label: "AP", aliases: ["AP", "ARALINGPANLIPUNAN"] },
  { key: "tle", code: "TLE", label: "TLE", aliases: ["TLE", "TECHNOLOGYANDLIVELIHOODEDUCATION"] },
  { key: "mapeh", code: "MAPEH", label: "MAPEH", aliases: ["MAPEH"] },
  { key: "esp", code: "ESP", label: "ESP", aliases: ["ESP", "VE", "EDUKASYONSAPAGPAPAKATAO", "VALUESEDUCATION"] },
  { key: "research", code: "RES", label: "Research", aliases: ["RES", "RESEARCH", "RESEARCH7", "RESEARCH8", "RESEARCH9", "RESEARCH10"] },
  { key: "journalism", code: "JOURN", label: "Journalism", aliases: ["JOURN", "JOURNALISM", "JOURNALISM7", "JOURNALISM8", "JOURNALISM9", "JOURNALISM10"] },
  { key: "spa_spec", code: "SPA", label: "SPA Specialization", aliases: ["SPA", "SPASPECIALIZATION", "ARTS", "SPARTS"] },
];

const SPECIALIZATION_SUBJECTS = { STE: "research", SPJ: "journalism", SPA: "spa_spec" };

const serviceError = (statusCode, code, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

const cleanToken = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const resolveSubjectDefinition = (subject) => {
  const tokens = [cleanToken(subject.subject_code), cleanToken(subject.subject_name)];
  return SUBJECT_DEFINITIONS.find((definition) =>
    definition.aliases.some((alias) => tokens.includes(alias)),
  ) || null;
};

const getTermPosition = (termName) => {
  const value = cleanToken(termName);
  if (value.includes("1") || value.startsWith("FIRST") || value.startsWith("1ST")) return 1;
  if (value.includes("2") || value.startsWith("SECOND") || value.startsWith("2ND")) return 2;
  if (value.includes("3") || value.startsWith("THIRD") || value.startsWith("3RD")) return 3;
  return null;
};

const getYearPart = (value) => {
  if (!value) return null;
  const match = String(value).match(/^([0-9]{4})/);
  if (match) return Number(match[1]);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.getUTCFullYear();
};

const formatSchoolYear = (startsOn, endsOn) => {
  const startYear = getYearPart(startsOn);
  const endYear = getYearPart(endsOn);
  return startYear && endYear ? `${startYear}-${endYear}` : "School year unavailable";
};

const formatPersonName = (person) => {
  const parts = [person.first_name];
  if (person.middle_name) parts.push(person.middle_name);
  parts.push(person.last_name);
  let base = parts.filter(Boolean).join(" ");
  if (person.extension_name) base = `${base}, ${person.extension_name}`;
  if (person.credentials) base = `${base}, ${person.credentials}`;
  return base;
};

const normalizeSex = (sex) => {
  const value = String(sex || "").trim().toUpperCase();
  if (value === "M" || value === "MALE") return "M";
  if (value === "F" || value === "FEMALE") return "F";
  return "UNSPECIFIED";
};

const buildLearnerName = (student) => {
  const middleInitial = student.middle_name ? ` ${student.middle_name.charAt(0)}.` : "";
  const extension = student.extension_name ? ` ${student.extension_name}` : "";
  return `${student.last_name}, ${student.first_name}${middleInitial}${extension}`.trim();
};

class MasterSheetService {
  static async getOptions(userId) {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
      throw serviceError(400, "INVALID_USER_ID", "A valid user is required.");
    }

    const [rows] = await db.execute(
      `SELECT
         saa.adviser_assignment_id,
         saa.section_id,
         saa.school_year_id,
         saa.assigned_from,
         saa.assigned_until,
         sec.section_name,
         gl.grade_level_name,
         sy.starts_on,
         sy.ends_on,
         sy.status AS school_year_status
       FROM SECTION_ADVISER_ASSIGNMENT saa
       INNER JOIN SECTION sec ON sec.section_id = saa.section_id
       INNER JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
       INNER JOIN SCHOOL_YEAR sy ON sy.school_year_id = saa.school_year_id
       WHERE saa.user_id = ?
       ORDER BY
         CASE WHEN LOWER(sy.status) = 'ongoing' THEN 0 ELSE 1 END,
         sy.starts_on DESC,
         sec.section_name ASC`,
      [numericUserId],
    );

    const latestByYear = new Map();
    for (const row of rows) {
      const syKey = String(row.school_year_id ?? '');
      const prev = latestByYear.get(syKey);
      if (!prev || Number(row.adviser_assignment_id || 0) > Number(prev.adviser_assignment_id || 0)) {
        latestByYear.set(syKey, row);
      }
    }

    return Array.from(latestByYear.values()).map((row) => ({
      adviserAssignmentId: Number(row.adviser_assignment_id),
      sectionId: Number(row.section_id),
      schoolYearId: Number(row.school_year_id),
      schoolYearLabel: formatSchoolYear(row.starts_on, row.ends_on),
      schoolYearStatus: row.school_year_status,
      gradeLevel: row.grade_level_name,
      sectionName: row.section_name,
      assignedFrom: row.assigned_from,
      assignedUntil: row.assigned_until,
      isCurrent: String(row.school_year_status || "").toLowerCase() === "ongoing",
    }));
  }

  static async getMasterSheet(adviserAssignmentId, userId, { studentId } = {}) {
    const assignmentId = Number(adviserAssignmentId);
    const numericUserId = Number(userId);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      throw serviceError(400, "INVALID_ASSIGNMENT_ID", "A valid adviser assignment is required.");
    }
    if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
      throw serviceError(400, "INVALID_USER_ID", "A valid user is required.");
    }

    const [assignmentRows] = await db.execute(
      `SELECT
         saa.adviser_assignment_id,
         saa.section_id,
         saa.school_year_id,
         saa.user_id,
         saa.assigned_from,
         saa.assigned_until,
         sec.section_name,
         gl.grade_level_name,
         sy.starts_on,
         sy.ends_on,
         sy.curriculum,
         CASE WHEN sec.is_specialized = 1 THEN p.program_code ELSE NULL END AS program_code,
         sy.status AS school_year_status,
         sch.school_name,
         sch.school_code,
         sch.region,
         sch.division,
         u.first_name,
         u.middle_name,
         u.last_name,
         u.extension_name,
         u.credentials
       FROM SECTION_ADVISER_ASSIGNMENT saa
       INNER JOIN SECTION sec ON sec.section_id = saa.section_id
       LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
       INNER JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
       INNER JOIN SCHOOL_YEAR sy ON sy.school_year_id = saa.school_year_id
       INNER JOIN SCHOOL sch ON sch.school_id = sy.school_id
       INNER JOIN USER u ON u.user_id = saa.user_id
       WHERE saa.adviser_assignment_id = ?
         AND saa.user_id = ?
       LIMIT 1`,
      [assignmentId, numericUserId],
    );

    if (!assignmentRows.length) {
      throw serviceError(
        403,
        "MASTER_SHEET_FORBIDDEN",
        "You do not have access to this section's Master Sheet.",
      );
    }

    const assignment = assignmentRows[0];
    const sectionParams = [assignment.section_id, assignment.school_year_id];
    const learnerParams = studentId == null ? sectionParams : [...sectionParams, studentId];
    const [termRows] = await db.execute(
      `SELECT term_id, term_name, starts_at, ends_at, grade_submission_deadline_at, status
       FROM ACADEMIC_TERM
       WHERE school_year_id = ?
       ORDER BY starts_at ASC, term_id ASC`,
      [assignment.school_year_id],
    );

    const [offeringRows] = await db.execute(
      `SELECT
         so.subject_offering_id,
         so.subject_id,
         s.subject_code,
         s.subject_name
       FROM SUBJECT_OFFERING so
       INNER JOIN SUBJECT s ON s.subject_id = so.subject_id
       WHERE so.section_id = ?
         AND so.school_year_id = ?
       ORDER BY s.subject_name ASC`,
      [assignment.section_id, assignment.school_year_id],
    );

    const [studentRows] = await db.execute(
      `SELECT
         ss.student_section_id,
         st.student_id,
         st.LRN AS lrn,
         st.first_name,
         st.middle_name,
         st.last_name,
         st.extension_name,
         st.sex
       FROM STUDENT_SECTION ss
       INNER JOIN STUDENT st ON st.student_id = ss.student_id
       WHERE ss.section_id = ?
         AND ss.school_year_id = ?
         AND (st.status = 'ACTIVE' OR st.status IS NULL)
         ${studentId == null ? '' : 'AND ss.student_id = ?'}
       ORDER BY
         CASE WHEN UPPER(st.sex) IN ('M', 'MALE') THEN 0
              WHEN UPPER(st.sex) IN ('F', 'FEMALE') THEN 1
              ELSE 2 END,
         st.last_name,
         st.first_name,
         st.middle_name`,
      learnerParams,
    );

    const [gradeSheetRows] = await db.execute(
      `SELECT gs.grade_sheet_id, gs.subject_offering_id, gs.term_id, gs.workflow_status, gs.lock_status, gs.submitted_at
       FROM GRADE_SHEET gs JOIN SUBJECT_OFFERING so ON so.subject_offering_id = gs.subject_offering_id
       WHERE so.section_id = ? AND so.school_year_id = ?`,
      [assignment.section_id, assignment.school_year_id],
    );
    const [savedGradeRows] = await db.execute(
      `SELECT sg.* FROM STUDENT_GRADE sg JOIN SUBJECT_OFFERING so ON so.subject_offering_id = sg.subject_offering_id
       WHERE so.section_id = ? AND so.school_year_id = ?
         ${studentId == null ? '' : 'AND sg.student_id = ?'}`,
      learnerParams,
    );

    let principalName = "";
    try {
      const [pRows] = await db.execute(
        `SELECT first_name, last_name, extension_name, credentials FROM USER WHERE role IN ('1', 'principal', '5') LIMIT 1`
      );
      if (pRows && pRows.length > 0) {
        const p = pRows[0];
        const baseName = `${p.first_name || ''} ${p.last_name || ''}`.trim();
        const ext = (p.extension_name || '').trim();
        const cred = (p.credentials || '').trim();
        let formatted = ext ? `${baseName}, ${ext}` : baseName;
        if (cred) formatted = `${formatted}, ${cred}`;
        principalName = formatted;
      }
    } catch {
      // Non-blocking if principal lookup fails
    }

    return this.buildResponse({
      assignment, termRows, offeringRows, studentRows, gradeSheetRows, savedGradeRows, principalName,
    });
  }

  static buildResponse({ assignment, termRows, offeringRows, studentRows, gradeSheetRows = [], savedGradeRows = [], principalName = "" }) {
    const warnings = new Set();
    const specializationKey = SPECIALIZATION_SUBJECTS[cleanToken(assignment.program_code)];
    const subjectDefinitions = SUBJECT_DEFINITIONS.filter((subject) =>
      !Object.values(SPECIALIZATION_SUBJECTS).includes(subject.key) || subject.key === specializationKey,
    );
    const terms = [1, 2, 3].map((position) => {
      const matches = termRows.filter((term) => getTermPosition(term.term_name) === position);
      if (matches.length > 1) warnings.add(`Term ${position} has duplicate academic-period records.`);
      const term = matches[0];
      return {
        position,
        termId: matches.length === 1 ? Number(term.term_id) : null,
        label: `Term ${position}`,
        status: term?.status || null,
        startsAt: term?.starts_at || null,
        endsAt: term?.ends_at || null,
        submissionDeadlineAt: term?.grade_submission_deadline_at || null,
      };
    });

    const offeringsBySubjectKey = new Map(subjectDefinitions.map((subject) => [subject.key, []]));
    for (const offering of offeringRows) {
      const definition = resolveSubjectDefinition(offering);
      if (definition && offeringsBySubjectKey.has(definition.key)) {
        offeringsBySubjectKey.get(definition.key).push(offering);
      }
    }

    const sheetsByOfferingAndTerm = new Map();
    for (const sheet of gradeSheetRows) {
      const key = `${sheet.subject_offering_id}:${sheet.term_id}`;
      if (!sheetsByOfferingAndTerm.has(key)) sheetsByOfferingAndTerm.set(key, []);
      sheetsByOfferingAndTerm.get(key).push(sheet);
    }

    const notOfferedSubjects = [];
    const subjects = subjectDefinitions.map((definition) => {
      const offerings = offeringsBySubjectKey.get(definition.key) || [];
      // A missing offering is a section-setup notice, not a learner-grade error.
      if (offerings.length === 0) notOfferedSubjects.push(definition.label);
      if (offerings.length > 1) warnings.add(`${definition.label} has duplicate subject offerings.`);
      return {
        key: definition.key,
        code: definition.code,
        label: definition.label,
        available: offerings.length === 1,
        subjectOfferingId: offerings.length === 1 ? Number(offerings[0].subject_offering_id) : null,
      };
    });

    let completedTermGrades = 0;
    let completedSubjectFinals = 0;
    const students = studentRows.map((student) => {
      const subjectGrades = {};
      for (const definition of subjectDefinitions) {
        const offerings = offeringsBySubjectKey.get(definition.key) || [];
        const offering = offerings.length === 1 ? offerings[0] : null;
        const termGrades = terms.map((term) => {
          if (!offering || !term.termId) return null;
          const sheetKey = `${offering.subject_offering_id}:${term.termId}`;
          const sheets = sheetsByOfferingAndTerm.get(sheetKey) || [];
          if (sheets.length !== 1) {
            if (sheets.length > 1) warnings.add(`${definition.label} ${term.label} has duplicate official grade sheets.`);
            return null;
          }

          const sheet = sheets[0];
          // Reopening retains submitted_at and the last accepted STUDENT_GRADE values.
          // A locked first draft is not a submission.
          const accepted = sheet.workflow_status === 'SUBMITTED'
            || (sheet.workflow_status === 'DRAFT' && Boolean(sheet.submitted_at));
          if (!accepted) return null;
          const candidates = savedGradeRows.filter(g => Number(g.subject_offering_id) === Number(offering.subject_offering_id)
            && Number(g.student_id) === Number(student.student_id) && getTermPosition(g.term) === term.position
            && (!g.mapeh_component || g.mapeh_component === 'ALL')
            && (!g.student_section_id || Number(g.student_section_id) === Number(student.student_section_id)))
            .map(g => ({ termGrade: g.quarterly_grade == null || g.quarterly_grade === '' ? null : Number(g.quarterly_grade) }));
          if (candidates.length !== 1 || !Number.isFinite(candidates[0].termGrade) || candidates[0].termGrade < 0 || candidates[0].termGrade > 100) return null;
          completedTermGrades += 1;
          return candidates[0].termGrade;
        });

        const finalGrade = termGrades.every((grade) => Number.isFinite(grade))
          ? Math.round(termGrades.reduce((sum, grade) => sum + grade, 0) / 3)
          : null;
        if (finalGrade !== null) completedSubjectFinals += 1;
        subjectGrades[definition.key] = { terms: termGrades, finalGrade };
      }

      const finalGrades = subjectDefinitions.map(
        (definition) => subjectGrades[definition.key].finalGrade,
      );
      const generalAverage = finalGrades.every((grade) => Number.isFinite(grade))
        ? Math.round(finalGrades.reduce((sum, grade) => sum + grade, 0) / subjectDefinitions.length)
        : null;

      return {
        studentSectionId: Number(student.student_section_id),
        studentId: Number(student.student_id),
        lrn: decryptLrn(student.lrn),
        firstName: student.first_name,
        middleName: student.middle_name,
        lastName: student.last_name,
        extensionName: student.extension_name,
        displayName: buildLearnerName(student),
        sex: normalizeSex(student.sex),
        grades: subjectGrades,
        generalAverage,
      };
    });

    if (students.some((student) => student.sex === "UNSPECIFIED")) {
      warnings.add("Some learners have no recognized sex value and appear after the female group.");
    }

    return {
      assignment: {
        adviserAssignmentId: Number(assignment.adviser_assignment_id),
        sectionId: Number(assignment.section_id),
        schoolYearId: Number(assignment.school_year_id),
      },
      school: {
        name: assignment.school_name,
        code: assignment.school_code,
        region: assignment.region,
        division: assignment.division,
      },
      schoolYear: {
        id: Number(assignment.school_year_id),
        label: formatSchoolYear(assignment.starts_on, assignment.ends_on),
        startsOn: assignment.starts_on,
        endsOn: assignment.ends_on,
        status: assignment.school_year_status,
        curriculum: assignment.curriculum,
      },
      section: {
        id: Number(assignment.section_id),
        gradeLevel: assignment.grade_level_name,
        name: assignment.section_name,
      },
      adviser: {
        userId: Number(assignment.user_id),
        name: formatPersonName(assignment),
      },
      principal: {
        name: principalName || "",
      },
      terms,
      subjects,
      subjectSetup: {
        configuredSubjectCount: subjects.length - notOfferedSubjects.length,
        templateSubjectCount: subjects.length,
        notOfferedSubjects,
      },
      students,
      completeness: {
        studentCount: students.length,
        completedTermGrades,
        expectedTermGrades: students.length * subjectDefinitions.length * 3,
        completedSubjectFinals,
        expectedSubjectFinals: students.length * subjectDefinitions.length,
        completedGeneralAverages: students.filter((student) => student.generalAverage !== null).length,
      },
      warnings: [...warnings],
      gradeFlowVersion: 2,
      submissionRevision: gradeSheetRows.map(s => `${s.grade_sheet_id}:${s.workflow_status}:${s.submitted_at || ''}`).sort().join('|'),
    };
  }
}

module.exports = MasterSheetService;
module.exports.SUBJECT_DEFINITIONS = SUBJECT_DEFINITIONS;
module.exports.resolveSubjectDefinition = resolveSubjectDefinition;
module.exports.getTermPosition = getTermPosition;
