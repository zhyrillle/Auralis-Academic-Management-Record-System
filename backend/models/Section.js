const db = require('../config/db');
const { decryptLrn } = require('../utils/encryption');
const ClassArchiveService = require('../services/ClassArchiveService');

class Section {
  static async resolveGradeLevelId(gradeLevelId, level) {
    if (gradeLevelId && !isNaN(Number(gradeLevelId))) {
      const [rows] = await db.execute('SELECT grade_level_id FROM GRADE_LEVEL WHERE grade_level_id = ? LIMIT 1', [Number(gradeLevelId)]);
      if (rows.length > 0) return rows[0].grade_level_id;
    }
    const searchVal = level || gradeLevelId;
    if (!searchVal) return 1;
    const num = parseInt(String(searchVal).replace(/\D/g, ''), 10);
    const [rows] = await db.execute(
      `SELECT grade_level_id FROM GRADE_LEVEL 
       WHERE grade_level_id = ? 
          OR UPPER(grade_level_name) = UPPER(?) 
          OR UPPER(grade_level_name) = UPPER(?) 
          OR UPPER(grade_level_name) = UPPER(?) 
       LIMIT 1`,
      [num || 0, String(searchVal).trim(), `G${num}`, `Grade ${num}`]
    );
    if (rows.length > 0) return rows[0].grade_level_id;
    const [fallbackRows] = await db.execute('SELECT grade_level_id FROM GRADE_LEVEL ORDER BY grade_level_id ASC LIMIT 1');
    return fallbackRows[0]?.grade_level_id || 1;
  }

  static async findAll() {
    const [rows] = await db.execute(`
      SELECT 
        sec.section_id,
        sec.section_id AS id,
        sec.section_name,
        sec.section_name AS name,
        sec.grade_level_id,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN sec.program_id
          ELSE 4 
        END AS program_id,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN p.program_code 
          ELSE 'EBEC' 
        END AS program_code,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN p.program_name 
          ELSE 'Enhanced Basic Education Curriculum' 
        END AS program_name,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN 1 
          ELSE 0 
        END AS is_specialized,
        COALESCE(gl.grade_level_name, 'G7') AS grade_level_name,
        COALESCE(gl.grade_level_name, 'G7') AS level,
        'Active' AS status,
        COUNT(DISTINCT s.student_id) AS student_count
      FROM SECTION sec
      LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
      LEFT JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
      LEFT JOIN STUDENT_SECTION ss ON ss.section_id = sec.section_id
      LEFT JOIN STUDENT s ON s.student_id = ss.student_id AND (s.status = 'ACTIVE' OR s.status IS NULL)
      GROUP BY sec.section_id, sec.section_name, sec.grade_level_id, sec.program_id, p.program_code, p.program_name, p.is_specialized, gl.grade_level_name
      ORDER BY sec.grade_level_id ASC, sec.section_name ASC
    `);
    return rows;
  }

  static async findById(id) {
    const [rows] = await db.execute(`
      SELECT 
        sec.section_id,
        sec.section_id AS id,
        sec.section_name,
        sec.section_name AS name,
        sec.grade_level_id,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN sec.program_id
          ELSE 4 
        END AS program_id,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN p.program_code 
          ELSE 'EBEC' 
        END AS program_code,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN p.program_name 
          ELSE 'Enhanced Basic Education Curriculum' 
        END AS program_name,
        CASE 
          WHEN sec.is_specialized = 1 AND sec.program_id IN (1, 2, 3) THEN 1 
          ELSE 0 
        END AS is_specialized,
        COALESCE(gl.grade_level_name, 'G7') AS grade_level_name,
        COALESCE(gl.grade_level_name, 'G7') AS level,
        'Active' AS status,
        COUNT(DISTINCT s.student_id) AS student_count
      FROM SECTION sec
      LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
      LEFT JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
      LEFT JOIN STUDENT_SECTION ss ON ss.section_id = sec.section_id
      LEFT JOIN STUDENT s ON s.student_id = ss.student_id AND (s.status = 'ACTIVE' OR s.status IS NULL)
      WHERE sec.section_id = ?
      GROUP BY sec.section_id, sec.section_name, sec.grade_level_id, sec.program_id, p.program_code, p.program_name, p.is_specialized, gl.grade_level_name
    `, [id]);
    return rows[0];
  }

  static async getActiveSchoolYearId() {
    const [rows] = await db.execute(`
      SELECT school_year_id FROM SCHOOL_YEAR 
      WHERE LOWER(status) IN ('active', 'ongoing') 
      ORDER BY school_year_id DESC LIMIT 1
    `);
    if (rows.length > 0) return rows[0].school_year_id;
    const [fallback] = await db.execute(`SELECT school_year_id FROM SCHOOL_YEAR ORDER BY school_year_id DESC LIMIT 1`);
    return fallback[0]?.school_year_id || 1;
  }

  static async findSubjectsBySection(sectionId, targetSchoolYearId = null) {
    const schoolYearId = targetSchoolYearId || await this.getActiveSchoolYearId();
    const [rows] = await db.execute(`
      SELECT 
        so.subject_offering_id,
        so.subject_id,
        so.section_id,
        so.school_year_id,
        s.subject_name,
        s.subject_code,
        s.description,
        COALESCE(p.program_code, 'EBEC') AS program_code,
        MIN(ta.teacher_assignment_id) AS teacher_assignment_id,
        MIN(u.user_id) AS teacher_id,
        GROUP_CONCAT(DISTINCT CONCAT(u.first_name, ' ', u.last_name) ORDER BY u.first_name, u.last_name SEPARATOR ', ') AS teacher_name,
        GROUP_CONCAT(DISTINCT u.email ORDER BY u.email SEPARATOR ', ') AS teacher_email
      FROM SUBJECT_OFFERING so
      INNER JOIN SUBJECT s ON s.subject_id = so.subject_id
      LEFT JOIN PROGRAM p ON p.program_id = s.program_id
      LEFT JOIN TEACHER_ASSIGNMENT ta ON ta.subject_offering_id = so.subject_offering_id
      LEFT JOIN USER u ON u.user_id = ta.user_id
      WHERE so.section_id = ? AND so.school_year_id = ?
      GROUP BY so.subject_offering_id, so.subject_id, so.section_id, so.school_year_id,
        s.subject_name, s.subject_code, s.description, p.program_code
      ORDER BY s.subject_name ASC
    `, [sectionId, schoolYearId]);
    return rows;
  }

  static async attachDefaultSubjects(sectionId, programId, isSpecialized, customSubjectIds = null, targetSchoolYearId = null) {
    const schoolYearId = targetSchoolYearId || await this.getActiveSchoolYearId();
    let subjectIds = customSubjectIds;
    if (!Array.isArray(subjectIds) || subjectIds.length === 0) {
      const finalProgId = isSpecialized ? (programId ? Number(programId) : 1) : 4;
      const [subjRows] = await db.execute(`
        SELECT subject_id FROM SUBJECT 
        WHERE (program_id = 4 OR program_id IS NULL)
           OR (program_id = ?)
        ORDER BY subject_id ASC
      `, [isSpecialized ? finalProgId : 0]);
      subjectIds = subjRows.map(r => r.subject_id);
    }

    const created = [];
    for (const subId of subjectIds) {
      const [existing] = await db.execute(
        `SELECT subject_offering_id FROM SUBJECT_OFFERING WHERE section_id = ? AND subject_id = ? AND school_year_id = ? LIMIT 1`,
        [sectionId, subId, schoolYearId]
      );
      if (existing.length > 0) continue;

      let cloudSoId = null;
      if (db.cloudPool) {
        try {
          const [cloudSec] = await db.cloudPool.query(
            `SELECT section_id FROM SECTION WHERE section_id = ? LIMIT 1`,
            [sectionId]
          );
          if (cloudSec.length > 0) {
            const [cloudRes] = await db.cloudPool.query(
              `INSERT INTO SUBJECT_OFFERING (subject_id, section_id, school_year_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE subject_offering_id = LAST_INSERT_ID(subject_offering_id)`,
              [subId, sectionId, schoolYearId]
            );
            cloudSoId = cloudRes.insertId;
          }
        } catch (cErr) {
          console.warn('[CloudSection] Auto subject offering dual-write failed:', cErr.message);
        }
      }

      if (cloudSoId) {
        await db.execute(
          `INSERT INTO SUBJECT_OFFERING (subject_offering_id, subject_id, section_id, school_year_id)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             subject_id = VALUES(subject_id),
             section_id = VALUES(section_id),
             school_year_id = VALUES(school_year_id)`,
          [cloudSoId, subId, sectionId, schoolYearId]
        );
        created.push(cloudSoId);
      } else {
        const [localRes] = await db.execute(
          `INSERT INTO SUBJECT_OFFERING (subject_id, section_id, school_year_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE subject_offering_id = LAST_INSERT_ID(subject_offering_id)`,
          [subId, sectionId, schoolYearId]
        );
        created.push(localRes.insertId);
      }
    }
    return { schoolYearId, count: created.length, created };
  }

  static async findAllGradeLevelSubjects(targetSchoolYearId = null) {
    const schoolYearId = targetSchoolYearId || await this.getActiveSchoolYearId();
    const [rows] = await db.execute(`
      SELECT 
        sec.grade_level_id,
        COALESCE(gl.grade_level_name, CONCAT('G', sec.grade_level_id + 6)) AS grade_level_name,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.description,
        s.program_id,
        COALESCE(p.program_code, 'EBEC') AS program_code,
        COALESCE(p.is_specialized, 0) AS is_specialized,
        COUNT(DISTINCT so.section_id) AS offering_count,
        GROUP_CONCAT(DISTINCT sec.section_id ORDER BY sec.section_id SEPARATOR ',') AS section_ids,
        GROUP_CONCAT(DISTINCT sec.section_name ORDER BY sec.section_name SEPARATOR ', ') AS section_names
      FROM SUBJECT_OFFERING so
      INNER JOIN SECTION sec ON sec.section_id = so.section_id
      INNER JOIN SUBJECT s ON s.subject_id = so.subject_id
      LEFT JOIN PROGRAM p ON p.program_id = s.program_id
      LEFT JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
      WHERE so.school_year_id = ?
      GROUP BY sec.grade_level_id, gl.grade_level_name, s.subject_id, s.subject_code, s.subject_name, s.description, s.program_id, p.program_code, p.is_specialized
      ORDER BY sec.grade_level_id ASC, s.subject_name ASC
    `, [schoolYearId]);
    return rows;
  }

  static async findSubjectsByGradeLevel(gradeLevelId, targetSchoolYearId = null) {
    const schoolYearId = targetSchoolYearId || await this.getActiveSchoolYearId();
    const [rows] = await db.execute(`
      SELECT 
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.description,
        s.program_id,
        COALESCE(p.program_code, 'EBEC') AS program_code,
        COALESCE(p.is_specialized, 0) AS is_specialized,
        COUNT(DISTINCT so.section_id) AS offering_count,
        GROUP_CONCAT(DISTINCT sec.section_id ORDER BY sec.section_id SEPARATOR ',') AS section_ids,
        GROUP_CONCAT(DISTINCT sec.section_name ORDER BY sec.section_name SEPARATOR ', ') AS section_names
      FROM SUBJECT_OFFERING so
      INNER JOIN SECTION sec ON sec.section_id = so.section_id
      INNER JOIN SUBJECT s ON s.subject_id = so.subject_id
      LEFT JOIN PROGRAM p ON p.program_id = s.program_id
      WHERE sec.grade_level_id = ? AND so.school_year_id = ?
      GROUP BY s.subject_id, s.subject_code, s.subject_name, s.description, s.program_id, p.program_code, p.is_specialized
      ORDER BY s.subject_name ASC
    `, [gradeLevelId, schoolYearId]);
    return rows;
  }

  static async addSubjectsToGradeLevel(gradeLevelId, { subject_ids, section_id = null, section_type = 'all', school_year_id = null }) {
    const schoolYearId = school_year_id || await this.getActiveSchoolYearId();
    const targetIds = Array.isArray(subject_ids) ? subject_ids.map(Number) : [];
    if (!targetIds.length) return { count: 0, sections_affected: 0 };

    let secQuery = `SELECT section_id, section_name, program_id, is_specialized FROM SECTION WHERE grade_level_id = ?`;
    const secParams = [gradeLevelId];
    if (section_id && section_id !== 'all') {
      secQuery += ` AND section_id = ?`;
      secParams.push(section_id);
    } else if (section_type === 'regular') {
      secQuery += ` AND (is_specialized = 0 OR is_specialized IS NULL)`;
    } else if (section_type === 'specialized') {
      secQuery += ` AND is_specialized = 1`;
    }
    const [sections] = await db.execute(secQuery, secParams);
    if (!sections.length) return { count: 0, sections_affected: 0 };

    const placeholders = targetIds.map(() => '?').join(',');
    const [subjects] = await db.execute(`
      SELECT s.subject_id, s.program_id, COALESCE(p.is_specialized, 0) AS is_specialized
      FROM SUBJECT s
      LEFT JOIN PROGRAM p ON p.program_id = s.program_id
      WHERE s.subject_id IN (${placeholders})
    `, targetIds);
    const subjectMap = new Map(subjects.map(s => [s.subject_id, s]));

    let totalCreated = 0;
    const affectedSections = new Set();

    for (const sec of sections) {
      const isSecSpec = Number(sec.is_specialized) === 1;
      const secProgId = Number(sec.program_id);

      for (const subId of targetIds) {
        const sub = subjectMap.get(subId);
        if (!sub) continue;

        // Rule: if section is not specialized, specialized subjects should not be added; if specialized, regular subjects should not be added
        if (!isSecSpec && (sub.is_specialized || (sub.program_id && sub.program_id !== 4))) {
          continue;
        }
        if (isSecSpec && (!sub.is_specialized && (!sub.program_id || sub.program_id === 4))) {
          continue;
        }
        if (isSecSpec && sub.program_id && sub.program_id !== 4 && Number(sub.program_id) !== secProgId) {
          continue;
        }

        const [existing] = await db.execute(
          `SELECT subject_offering_id FROM SUBJECT_OFFERING WHERE section_id = ? AND subject_id = ? AND school_year_id = ? LIMIT 1`,
          [sec.section_id, subId, schoolYearId]
        );
        if (existing.length > 0) continue;

        let cloudSoId = null;
        if (db.cloudPool) {
          try {
            const [cloudRes] = await db.cloudPool.query(
              `INSERT INTO SUBJECT_OFFERING (subject_id, section_id, school_year_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE subject_offering_id = LAST_INSERT_ID(subject_offering_id)`,
              [subId, sec.section_id, schoolYearId]
            );
            cloudSoId = cloudRes.insertId;
          } catch (cErr) {
            console.warn('[CloudSection] Grade-level add subject offering cloud insert failed:', cErr.message);
          }
        }

        if (cloudSoId) {
          await db.execute(
            `INSERT INTO SUBJECT_OFFERING (subject_offering_id, subject_id, section_id, school_year_id)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               subject_id = VALUES(subject_id),
               section_id = VALUES(section_id),
               school_year_id = VALUES(school_year_id)`,
            [cloudSoId, subId, sec.section_id, schoolYearId]
          );
        } else {
          await db.execute(
            `INSERT INTO SUBJECT_OFFERING (subject_id, section_id, school_year_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE subject_offering_id = LAST_INSERT_ID(subject_offering_id)`,
            [subId, sec.section_id, schoolYearId]
          );
        }

        totalCreated++;
        affectedSections.add(sec.section_id);
      }
    }

    return {
      count: totalCreated,
      sections_affected: affectedSections.size,
    };
  }

  static async dropSubjectFromGradeLevel(gradeLevelId, subjectId, { section_id = null, section_type = 'all', school_year_id = null }) {
    const schoolYearId = school_year_id || await this.getActiveSchoolYearId();

    let secQuery = `SELECT section_id FROM SECTION WHERE grade_level_id = ?`;
    const secParams = [gradeLevelId];
    if (section_id && section_id !== 'all') {
      secQuery += ` AND section_id = ?`;
      secParams.push(section_id);
    } else if (section_type === 'regular') {
      secQuery += ` AND (is_specialized = 0 OR is_specialized IS NULL)`;
    } else if (section_type === 'specialized') {
      secQuery += ` AND is_specialized = 1`;
    }
    const [sections] = await db.execute(secQuery, secParams);
    if (!sections.length) return { dropped_count: 0, blocked_count: 0, blocked_sections: [] };

    const sectionIds = sections.map(s => s.section_id);
    const placeholders = sectionIds.map(() => '?').join(',');

    const [offerings] = await db.execute(
      `SELECT so.subject_offering_id, so.section_id, sec.section_name
       FROM SUBJECT_OFFERING so
       INNER JOIN SECTION sec ON sec.section_id = so.section_id
       WHERE so.subject_id = ? AND so.school_year_id = ? AND so.section_id IN (${placeholders})`,
      [subjectId, schoolYearId, ...sectionIds]
    );

    if (!offerings.length) return { dropped_count: 0, blocked_count: 0, blocked_sections: [] };

    let droppedCount = 0;
    const blockedSections = [];

    for (const off of offerings) {
      const [scoreCheck] = await db.execute(
        `SELECT score_id FROM SCORE s
         INNER JOIN TEACHER_ASSIGNMENT ta ON ta.teacher_assignment_id = s.teacher_assignment_id
         WHERE ta.subject_offering_id = ? LIMIT 1`,
        [off.subject_offering_id]
      ).catch(() => [[]]);

      const [gradeCheck] = await db.execute(
        `SELECT student_grade_id FROM STUDENT_GRADE WHERE subject_offering_id = ? LIMIT 1`,
        [off.subject_offering_id]
      ).catch(() => [[]]);

      if (scoreCheck.length > 0 || gradeCheck.length > 0) {
        blockedSections.push(off.section_name);
        continue;
      }

      if (db.cloudPool) {
        try {
          await db.cloudPool.query(`DELETE FROM TEACHER_ASSIGNMENT WHERE subject_offering_id = ?`, [off.subject_offering_id]).catch(() => {});
          await db.cloudPool.query(`DELETE FROM SUBJECT_OFFERING WHERE subject_offering_id = ?`, [off.subject_offering_id]).catch(() => {});
        } catch (cErr) {
          console.warn('[CloudSection] Drop subject cloud failed:', cErr.message);
        }
      }

      await db.execute(`DELETE FROM TEACHER_ASSIGNMENT WHERE subject_offering_id = ?`, [off.subject_offering_id]).catch(() => {});
      await db.execute(`DELETE FROM SUBJECT_OFFERING WHERE subject_offering_id = ?`, [off.subject_offering_id]).catch(() => {});
      droppedCount++;
    }

    return {
      dropped_count: droppedCount,
      blocked_count: blockedSections.length,
      blocked_sections: blockedSections,
    };
  }

  static async create(data) {
    let { section_name, name, grade_level_id, level, program_id, is_specialized, subject_ids, school_year_id } = data;
    const finalName = (section_name || name || '').trim();
    const finalGradeLevelId = await this.resolveGradeLevelId(grade_level_id, level);
    const finalIsSpec = is_specialized ? 1 : 0;
    const finalProgId = finalIsSpec ? (program_id ? Number(program_id) : 1) : 4;

    const [result] = await db.execute(
      `INSERT INTO SECTION (section_name, grade_level_id, program_id, is_specialized) VALUES (?, ?, ?, ?)`,
      [finalName, finalGradeLevelId, finalProgId, finalIsSpec]
    );
    const sectionId = result.insertId;

    try {
      await this.attachDefaultSubjects(sectionId, finalProgId, finalIsSpec, subject_ids, school_year_id);
    } catch (soErr) {
      console.warn('Failed to auto-attach subjects to section:', soErr.message);
    }

    return sectionId;
  }

  static async update(id, data) {
    let { section_name, name, grade_level_id, level, program_id, is_specialized } = data;
    const finalName = (section_name || name || '').trim();
    
    const updates = [];
    const values = [];
    if (finalName) {
      updates.push('section_name = ?');
      values.push(finalName);
    }
    if (grade_level_id !== undefined || level !== undefined) {
      const finalGradeLevelId = await this.resolveGradeLevelId(grade_level_id, level);
      updates.push('grade_level_id = ?');
      values.push(finalGradeLevelId);
    }

    const finalIsSpec = is_specialized !== undefined ? (is_specialized ? 1 : 0) : null;
    let finalProgId = program_id !== undefined ? (program_id ? Number(program_id) : null) : null;

    if (finalIsSpec !== null) {
      updates.push('is_specialized = ?');
      values.push(finalIsSpec);
      if (finalIsSpec === 1) {
        finalProgId = finalProgId || 1;
        updates.push('program_id = ?');
        values.push(finalProgId);
      } else {
        finalProgId = 4;
        updates.push('program_id = ?');
        values.push(4);
      }
    } else if (program_id !== undefined) {
      updates.push('program_id = ?');
      values.push(program_id || 4);
    }

    if (updates.length > 0) {
      values.push(id);
      await db.execute(`UPDATE SECTION SET ${updates.join(', ')} WHERE section_id = ?`, values);
    }

    // Synchronize all students currently assigned to this section
    if (finalProgId !== null) {
      await db.execute(`
        UPDATE STUDENT s
        JOIN STUDENT_SECTION ss ON ss.student_id = s.student_id
        SET s.program_id = ?
        WHERE ss.section_id = ?
      `, [finalProgId, id]);
    }

    return this.findById(id);
  }

  static async deleteCascade(target, id) {
    if (!id || !target) return false;
    const q = (sql, params) => target.query(sql, params).catch(e => {
      // Ignore warnings for missing tables/columns in partial environments
      if (!e.message.includes("doesn't exist")) {
        console.warn(`[SectionDeleteCascade] ${e.message}`);
      }
    });

    // 1. Temporary Reopenings tied to Grade Sheets or Teacher Assignments in this section
    await q(`
      DELETE tr FROM TEMPORARY_REOPENING tr
      JOIN GRADE_REOPEN_REQUEST grr ON grr.request_id = tr.request_id
      JOIN GRADE_SHEET gs ON gs.grade_sheet_id = grr.grade_sheet_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = gs.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    await q(`
      DELETE tr FROM TEMPORARY_REOPENING tr
      JOIN GRADE_REOPEN_REQUEST grr ON grr.request_id = tr.request_id
      JOIN TEACHER_ASSIGNMENT ta ON ta.teacher_assignment_id = grr.teacher_assignment_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = ta.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    // 2. Grade Reopen Requests
    await q(`
      DELETE grr FROM GRADE_REOPEN_REQUEST grr
      JOIN GRADE_SHEET gs ON gs.grade_sheet_id = grr.grade_sheet_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = gs.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    await q(`
      DELETE grr FROM GRADE_REOPEN_REQUEST grr
      JOIN TEACHER_ASSIGNMENT ta ON ta.teacher_assignment_id = grr.teacher_assignment_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = ta.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    // 3. Scores
    await q(`
      DELETE sc FROM SCORE sc
      JOIN GRADE_ACTIVITY ga ON ga.activity_id = sc.activity_id
      JOIN GRADE_SHEET gs ON gs.grade_sheet_id = ga.grade_sheet_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = gs.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    await q(`
      DELETE sc FROM SCORE sc
      JOIN STUDENT_SECTION ss ON ss.student_section_id = sc.student_section_id
      WHERE ss.section_id = ?
    `, [id]);

    // 4. Grade Activities
    await q(`
      DELETE ga FROM GRADE_ACTIVITY ga
      JOIN GRADE_SHEET gs ON gs.grade_sheet_id = ga.grade_sheet_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = gs.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    // 5. Grade Sheets
    await q(`
      DELETE gs FROM GRADE_SHEET gs
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = gs.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    // 6. Transmuted Student Grades
    await q(`
      DELETE sg FROM STUDENT_GRADE sg
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = sg.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    await q(`
      DELETE sg FROM STUDENT_GRADE sg
      JOIN STUDENT_SECTION ss ON ss.student_section_id = sg.student_section_id
      WHERE ss.section_id = ?
    `, [id]);

    // 7. Attendance
    await q(`
      DELETE a FROM ATTENDANCE a
      JOIN STUDENT_SECTION ss ON ss.student_section_id = a.student_section_id
      WHERE ss.section_id = ?
    `, [id]);

    // 8. Attendance Sheets
    await q(`
      DELETE ash FROM ATTENDANCE_SHEET ash
      JOIN TEACHER_ASSIGNMENT ta ON ta.teacher_assignment_id = ash.teacher_assignment_id
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = ta.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    await q(`
      DELETE ash FROM ATTENDANCE_SHEET ash
      JOIN SECTION_ADVISER_ASSIGNMENT saa ON saa.adviser_assignment_id = ash.adviser_assignment_id
      WHERE saa.section_id = ?
    `, [id]);

    // 9. Phil-IRI Assessments & Screenings
    await q(`
      DELETE pia FROM PHIL_IRI_ASSESSMENT pia
      JOIN STUDENT_SECTION ss ON ss.student_section_id = pia.student_section_id
      WHERE ss.section_id = ?
    `, [id]);

    await q(`
      DELETE pia FROM PHIL_IRI_ASSESSMENT pia
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = pia.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    await q(`
      DELETE pis FROM PHIL_IRI_SCREENING pis
      JOIN STUDENT_SECTION ss ON ss.student_section_id = pis.student_section_id
      WHERE ss.section_id = ?
    `, [id]);

    // 10. Teacher Assignments
    await q(`
      DELETE ta FROM TEACHER_ASSIGNMENT ta
      JOIN SUBJECT_OFFERING so ON so.subject_offering_id = ta.subject_offering_id
      WHERE so.section_id = ?
    `, [id]);

    // 11. Subject Offerings
    await q('DELETE FROM SUBJECT_OFFERING WHERE section_id = ?', [id]);

    // 12. Section Adviser Assignments
    await q('DELETE FROM SECTION_ADVISER_ASSIGNMENT WHERE section_id = ?', [id]);

    // 13. Student Sections
    await q('DELETE FROM STUDENT_SECTION WHERE section_id = ?', [id]);

    // 14. Finally delete the section
    const [result] = await target.query('DELETE FROM SECTION WHERE section_id = ?', [id]);
    return result && result.affectedRows > 0;
  }

  static async delete(id) {
    return this.deleteCascade(db, id);
  }

  static async archiveClass(userId, input) {
    try {
      return await ClassArchiveService.change(userId, input, false, db.cloudPool || db);
    } catch (err) {
      if (db.cloudPool && (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND' || /connect|timeout/i.test(err.message))) {
        return await ClassArchiveService.change(userId, input, false, db);
      }
      throw err;
    }
  }

  static async restoreClass(userId, input) {
    try {
      return await ClassArchiveService.change(userId, input, true, db.cloudPool || db);
    } catch (err) {
      if (db.cloudPool && (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND' || /connect|timeout/i.test(err.message))) {
        return await ClassArchiveService.change(userId, input, true, db);
      }
      throw err;
    }
  }

  static async findAdviserSections(userId, options = {}) {
    let database = db.cloudPool || db;
    await ClassArchiveService.ensureSchema(database);
    if (database !== db && typeof db?.execute === 'function') {
      await ClassArchiveService.ensureSchema(db).catch(() => {});
    }

    let localSecIdSet = null;
    if (database !== db && typeof db?.execute === 'function') {
      try {
        const [localSecs] = await db.execute(`SELECT section_id FROM SECTION`);
        localSecIdSet = new Set((localSecs || []).map(s => Number(s.section_id)));
      } catch (_) {}
    }

    let advisoryRows = [];
    let advisoryError = null;
    try {
      // 1. Advisory Sections for user (via SECTION_ADVISER_ASSIGNMENT)
      const [rows] = await database.execute(
         `SELECT DISTINCT
           saa.adviser_assignment_id,
           sec.section_id,
           saa.school_year_id,
           sec.section_name,
           sec.program_id,
           p.program_code,
           p.program_name,
           COALESCE(p.is_specialized, 0) AS is_specialized,
           gl.grade_level_id,
           gl.grade_level_name,
           'Advisory Class' AS class_type,
           sy.ends_on AS school_year_end,
           sy.status AS school_year_status,
           COALESCE(saa.is_archived, 0) AS is_archived_col,
           saa.archived_at AS archived_at_col
         FROM SECTION_ADVISER_ASSIGNMENT saa
         INNER JOIN SECTION sec ON sec.section_id = saa.section_id
         LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
         INNER JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
         LEFT JOIN SCHOOL_YEAR sy ON sy.school_year_id = saa.school_year_id
         WHERE saa.user_id = ?
         ORDER BY gl.grade_level_id ASC, sec.section_name ASC`,
        [userId]
      );
      advisoryRows = rows || [];
    } catch (err) {
      advisoryError = err;
      console.warn('Advisory sections query error:', err.message);
    }

    if (database !== db && typeof db?.execute === 'function') {
      try {
        const [localRows] = await db.execute(
           `SELECT DISTINCT
             saa.adviser_assignment_id,
             sec.section_id,
             saa.school_year_id,
             sec.section_name,
             sec.program_id,
             p.program_code,
             p.program_name,
             COALESCE(p.is_specialized, 0) AS is_specialized,
             gl.grade_level_id,
             gl.grade_level_name,
             'Advisory Class' AS class_type,
             sy.ends_on AS school_year_end,
             sy.status AS school_year_status,
             COALESCE(saa.is_archived, 0) AS is_archived_col,
             saa.archived_at AS archived_at_col
           FROM SECTION_ADVISER_ASSIGNMENT saa
           INNER JOIN SECTION sec ON sec.section_id = saa.section_id
           LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
           INNER JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
           LEFT JOIN SCHOOL_YEAR sy ON sy.school_year_id = saa.school_year_id
           WHERE saa.user_id = ?
           ORDER BY gl.grade_level_id ASC, sec.section_name ASC`,
          [userId]
        );
        if (localSecIdSet && localSecIdSet.size > 0) {
          advisoryRows = advisoryRows.filter(r => localSecIdSet.has(Number(r.section_id)));
        }
        if (Array.isArray(localRows)) {
          const localKeys = new Set(localRows.map(lr => `${lr.section_id}:${lr.school_year_id}`));
          advisoryRows = advisoryRows.filter(cr => !localKeys.has(`${cr.section_id}:${cr.school_year_id}`));
          advisoryRows.push(...localRows);
        }
        advisoryError = null;
      } catch (localErr) {
        console.warn('Local advisory sections fallback/merge error:', localErr.message);
      }
    }

    let teacherRows = [];
    let teacherError = null;
    try {
      // 2. Regular / Teaching Classes for user (via TEACHER_ASSIGNMENT)
      const [rows] = await database.execute(
        `SELECT DISTINCT
           ta.teacher_assignment_id,
           so.subject_offering_id,
           so.subject_id,
           sec.section_id,
           so.school_year_id,
           sec.section_name,
           sec.program_id,
           p.program_code,
           p.program_name,
           COALESCE(p.is_specialized, 0) AS is_specialized,
           gl.grade_level_id,
           gl.grade_level_name,
           s.subject_name,
           'Regular Class' AS class_type,
           sy.ends_on AS school_year_end,
           sy.status AS school_year_status,
           COALESCE(ta.is_archived, 0) AS is_archived_col,
           ta.archived_at AS archived_at_col
         FROM TEACHER_ASSIGNMENT ta
         INNER JOIN SUBJECT_OFFERING so ON so.subject_offering_id = ta.subject_offering_id
         INNER JOIN SECTION sec ON sec.section_id = so.section_id
         LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
         INNER JOIN SUBJECT s ON s.subject_id = so.subject_id
         INNER JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
         LEFT JOIN SCHOOL_YEAR sy ON sy.school_year_id = so.school_year_id
         WHERE ta.user_id = ?
         ORDER BY gl.grade_level_id ASC, sec.section_name ASC`,
        [userId]
      );
      teacherRows = rows || [];
    } catch (err) {
      teacherError = err;
      console.warn('Teacher sections query error:', err.message);
    }

    if (database !== db && typeof db?.execute === 'function') {
      try {
        const [localRows] = await db.execute(
          `SELECT DISTINCT
             ta.teacher_assignment_id,
             so.subject_offering_id,
             so.subject_id,
             sec.section_id,
             so.school_year_id,
             sec.section_name,
             sec.program_id,
             p.program_code,
             p.program_name,
             COALESCE(p.is_specialized, 0) AS is_specialized,
             gl.grade_level_id,
             gl.grade_level_name,
             s.subject_name,
             'Regular Class' AS class_type,
             sy.ends_on AS school_year_end,
             sy.status AS school_year_status,
             COALESCE(ta.is_archived, 0) AS is_archived_col,
             ta.archived_at AS archived_at_col
           FROM TEACHER_ASSIGNMENT ta
           INNER JOIN SUBJECT_OFFERING so ON so.subject_offering_id = ta.subject_offering_id
           INNER JOIN SECTION sec ON sec.section_id = so.section_id
           LEFT JOIN PROGRAM p ON p.program_id = sec.program_id
           INNER JOIN SUBJECT s ON s.subject_id = so.subject_id
           INNER JOIN GRADE_LEVEL gl ON gl.grade_level_id = sec.grade_level_id
           LEFT JOIN SCHOOL_YEAR sy ON sy.school_year_id = so.school_year_id
           WHERE ta.user_id = ?
           ORDER BY gl.grade_level_id ASC, sec.section_name ASC`,
          [userId]
        );
        if (localSecIdSet && localSecIdSet.size > 0) {
          teacherRows = teacherRows.filter(r => localSecIdSet.has(Number(r.section_id)));
        }
        if (Array.isArray(localRows)) {
          const localKeys = new Set(localRows.map(lr => `${lr.section_id}:${lr.subject_offering_id || lr.teacher_assignment_id}`));
          teacherRows = teacherRows.filter(cr => !localKeys.has(`${cr.section_id}:${cr.subject_offering_id || cr.teacher_assignment_id}`));
          teacherRows.push(...localRows);
        }
        teacherError = null;
      } catch (localErr) {
        console.warn('Local teacher sections fallback/merge error:', localErr.message);
      }
    }

    if (advisoryError && teacherError) {
      throw Object.assign(new Error('Unable to connect to the sections database.'), {
        code: 'SECTIONS_DB_ERROR',
        statusCode: 503,
      });
    }

    // Align with Admin User Management (ORDER BY adviser_assignment_id DESC LIMIT 1 per school year):
    // keep only the latest advisory assignment per school year so superseded advisory rows
    // do not turn subject teaching classes in another section into Advisory Classes.
    const latestAdvisoryByYear = new Map();
    for (const row of advisoryRows) {
      const syKey = String(row.school_year_id ?? '');
      const prev = latestAdvisoryByYear.get(syKey);
      if (!prev || Number(row.adviser_assignment_id || 0) > Number(prev.adviser_assignment_id || 0)) {
        latestAdvisoryByYear.set(syKey, row);
      }
    }
    advisoryRows = Array.from(latestAdvisoryByYear.values());

    const advisorySections = new Set(advisoryRows.map(row => `${row.section_id}:${row.school_year_id}`));

    const checkIsSpecialized = (val) => {
      if (val === null || val === undefined) return false;
      if (val === 1 || val === "1" || val === true || val === "true") return true;
      if (typeof val === "number" && val > 0) return true;
      return false;
    };

    const result = [];
    const addedSectionAssignments = new Set();

    // Fetch active academic terms and deadlines for relevant school years
    const schoolYearIds = [...new Set([
      ...advisoryRows.map(r => r.school_year_id),
      ...teacherRows.map(r => r.school_year_id),
    ].filter(Boolean))];

    const yearTermInfo = {};
    if (schoolYearIds.length > 0) {
      try {
        const placeholders = schoolYearIds.map(() => '?').join(', ');
        let termRows;
        try {
          const [rows] = await database.execute(
            `SELECT term_id, school_year_id, term_name, starts_at, ends_at, grade_submission_deadline_at, status
             FROM ACADEMIC_TERM
             WHERE school_year_id IN (${placeholders})
             ORDER BY starts_at ASC, term_id ASC`,
            schoolYearIds
          );
          termRows = rows;
        } catch (termErr) {
          if (database !== db && typeof db?.execute === 'function') {
            const [rows] = await db.execute(
              `SELECT term_id, school_year_id, term_name, starts_at, ends_at, grade_submission_deadline_at, status
               FROM ACADEMIC_TERM
               WHERE school_year_id IN (${placeholders})
               ORDER BY starts_at ASC, term_id ASC`,
              schoolYearIds
            );
            termRows = rows;
          } else {
            throw termErr;
          }
        }

        const now = Date.now();
        const normalizeTermCode = (name) => {
          const val = String(name || '').toUpperCase();
          if (val.includes('1') || val.includes('FIRST')) return 'T1';
          if (val.includes('2') || val.includes('SECOND')) return 'T2';
          if (val.includes('3') || val.includes('THIRD')) return 'T3';
          return null;
        };

        for (const syId of schoolYearIds) {
          const terms = termRows.filter(t => Number(t.school_year_id) === Number(syId));
          if (!terms.length) continue;

          let active = terms.find(t => t.starts_at && t.ends_at && new Date(t.starts_at).getTime() <= now && new Date(t.ends_at).getTime() > now);
          if (!active) {
            active = terms.find(t => ['ongoing', 'open'].includes(String(t.status || '').toLowerCase()));
          }
          if (!active) {
            active = terms.find(t => t.starts_at && new Date(t.starts_at).getTime() > now) || terms[0];
          }

          const termDeadlines = {};
          terms.forEach(t => {
            const code = normalizeTermCode(t.term_name);
            if (code && t.grade_submission_deadline_at) {
              const dt = new Date(t.grade_submission_deadline_at);
              termDeadlines[code] = Number.isFinite(dt.getTime()) ? dt.toISOString() : String(t.grade_submission_deadline_at);
            }
          });

          const activeDeadline = active?.grade_submission_deadline_at ? new Date(active.grade_submission_deadline_at) : null;
          yearTermInfo[syId] = {
            activeTermCode: active ? normalizeTermCode(active.term_name) : 'T1',
            deadline: activeDeadline && Number.isFinite(activeDeadline.getTime()) ? activeDeadline.toISOString() : null,
            termDeadlines,
          };
        }
      } catch (err) {
        console.warn('Academic terms query error in findAdviserSections:', err.message);
      }
    }

    const currentYear = new Date().getFullYear();
    const computeArchiveStatus = (assignmentType, assignmentId, sectionId, isArchivedCol, archivedAtCol, syStatus, syEnd) => {
      const normalizedSyStatus = String(syStatus || '').toLowerCase();
      const isSchoolYearEnded = normalizedSyStatus === 'completed' ||
                                normalizedSyStatus === 'archived' ||
                                (normalizedSyStatus !== 'ongoing' && syEnd && Number(syEnd) < currentYear);

      const isManuallyArchived = Boolean(isArchivedCol == 1 || isArchivedCol === true);
      const isArchived = Boolean(isManuallyArchived || isSchoolYearEnded);

      let archivedReason = null;
      let archivedAt = null;

      if (isSchoolYearEnded) {
        archivedReason = 'School Year Ended';
        archivedAt = syEnd ? `${syEnd}-07-31T00:00:00.000Z` : new Date().toISOString();
      } else if (isManuallyArchived) {
        archivedReason = 'Manually archived';
        archivedAt = archivedAtCol || new Date().toISOString();
      }

      return { isArchived, archivedAt, archivedReason };
    };

    // Advisory standing and each teaching assignment have separate cards and views.
    for (const row of advisoryRows) {
      const sectionAssignmentKey = `${row.section_id}:${row.school_year_id}`;
      if (!addedSectionAssignments.has(sectionAssignmentKey)) {
        addedSectionAssignments.add(sectionAssignmentKey);
        const gradeNum = parseInt(String(row.grade_level_name).replace(/\D/g, "")) || "";
        const isSpecialized = checkIsSpecialized(row.is_specialized);
        const progCode = row.program_code && String(row.program_code).toUpperCase() !== "EBEC" ? String(row.program_code).toUpperCase() : null;
        const displayClassType = isSpecialized && progCode
          ? `Advisory Class - ${progCode}`
          : "Advisory Class";

        const termInfo = yearTermInfo[row.school_year_id];
        const activeDeadline = termInfo?.deadline || (row.school_year_end ? `${row.school_year_end}-07-31` : "2026-07-31");
        const activeTerm = termInfo?.activeTermCode || "T1";
        const termDeadlines = termInfo?.termDeadlines || {};

        const archiveInfo = computeArchiveStatus(
          'advisory',
          row.adviser_assignment_id,
          row.section_id,
          row.is_archived_col,
          row.archived_at_col,
          row.school_year_status,
          row.school_year_end
        );

        result.push({
          id: `advisory-${row.adviser_assignment_id}`,
          assignmentType: "advisory",
          assignmentId: Number(row.adviser_assignment_id),
          adviser_assignment_id: Number(row.adviser_assignment_id),
          section_id: row.section_id,
          program_id: row.program_id || null,
          program_code: row.program_code || null,
          program_name: row.program_name || null,
          schoolYearId: Number(row.school_year_id),
          school_year_id: Number(row.school_year_id),
          subject_id: null,
          subject_offering_id: null,
          sectionName: row.section_name,
          gradeLevel: gradeNum ? `G${gradeNum}` : row.grade_level_name,
          grade_level_name: row.grade_level_name,
          subject: "All subjects",
          classType: displayClassType,
          is_specialized: isSpecialized ? 1 : 0,
          isAdviser: true,
          active_term: activeTerm,
          deadline: activeDeadline,
          termDeadlines: termDeadlines,
          submitted: false,
          is_archived: archiveInfo.isArchived,
          archived_at: archiveInfo.archivedAt,
          archived_reason: archiveInfo.archivedReason,
        });
      }
    }

    // Keep subject cards even when this user advises the same section and year.
    for (const row of teacherRows) {
      const teacherKey = `${row.section_id}:${row.school_year_id}:${row.subject_offering_id}`;
      const isAdviser = advisorySections.has(`${row.section_id}:${row.school_year_id}`);

      if (!addedSectionAssignments.has(teacherKey)) {
        addedSectionAssignments.add(teacherKey);
        const gradeNum = parseInt(String(row.grade_level_name).replace(/\D/g, "")) || "";
        const isSpecialized = checkIsSpecialized(row.is_specialized);
        const progCode = row.program_code && String(row.program_code).toUpperCase() !== "EBEC" ? String(row.program_code).toUpperCase() : null;
        const displayClassType = isAdviser
          ? (isSpecialized && progCode ? `Advisory Class - ${progCode}` : "Advisory Class")
          : isSpecialized && progCode
          ? `Special Program - ${progCode}`
          : isSpecialized
          ? "Special Program"
          : "Regular Class";

        const termInfo = yearTermInfo[row.school_year_id];
        const activeDeadline = termInfo?.deadline || (row.school_year_end ? `${row.school_year_end}-08-15` : "2026-08-15");
        const activeTerm = termInfo?.activeTermCode || "T1";
        const termDeadlines = termInfo?.termDeadlines || {};

        const archiveInfo = computeArchiveStatus(
          'teaching',
          row.teacher_assignment_id,
          row.section_id,
          row.is_archived_col,
          row.archived_at_col,
          row.school_year_status,
          row.school_year_end
        );

        result.push({
          id: `teaching-${row.teacher_assignment_id}`,
          assignmentType: "teaching",
          assignmentId: Number(row.teacher_assignment_id),
          teacher_assignment_id: Number(row.teacher_assignment_id),
          section_id: row.section_id,
          program_id: row.program_id || null,
          program_code: row.program_code || null,
          program_name: row.program_name || null,
          schoolYearId: Number(row.school_year_id),
          school_year_id: Number(row.school_year_id),
          subject_id: row.subject_id,
          subject_offering_id: row.subject_offering_id,
          sectionName: row.section_name,
          gradeLevel: gradeNum ? `G${gradeNum}` : row.grade_level_name,
          grade_level_name: row.grade_level_name,
          subject: row.subject_name || "Mathematics",
          classType: displayClassType,
          is_specialized: isSpecialized ? 1 : 0,
          isAdviser,
          active_term: activeTerm,
          deadline: activeDeadline,
          termDeadlines: termDeadlines,
          submitted: false,
          is_archived: archiveInfo.isArchived,
          archived_at: archiveInfo.archivedAt,
          archived_reason: archiveInfo.archivedReason,
        });
      }
    }

    if (options && options.archived === true) {
      return result.filter(r => r.is_archived === true);
    }
    if (options && options.archived === 'all') {
      return result;
    }
    return result.filter(r => !r.is_archived);
  }

  static async findStudentsBySection(sectionId, subjectOfferingId = null, subjectId = null, subjectName = null) {
    let cleanSectionId = typeof sectionId === "number" ? sectionId : (parseInt(String(sectionId).replace(/\D/g, ""), 10) || null);
    let cleanOfferingId = null;
    let cleanSubjectId = subjectId && !isNaN(Number(subjectId)) ? Number(subjectId) : null;

    if (subjectOfferingId && !isNaN(Number(subjectOfferingId)) && !String(subjectOfferingId).includes("-")) {
      cleanOfferingId = Number(subjectOfferingId);
    } else if (typeof subjectOfferingId === "string" && subjectOfferingId.startsWith("offering-")) {
      cleanOfferingId = parseInt(subjectOfferingId.replace("offering-", ""), 10) || null;
    }

    // If cleanOfferingId is missing, resolve matching offering from SUBJECT_OFFERING by section_id + subject_id or subject_name
    if (!cleanOfferingId && cleanSectionId) {
      try {
        let offeringQuery = `
          SELECT so.subject_offering_id 
          FROM SUBJECT_OFFERING so
          LEFT JOIN SUBJECT s ON s.subject_id = so.subject_id
          WHERE so.section_id = ?`;
        let params = [cleanSectionId];

        if (cleanSubjectId) {
          offeringQuery += ` AND so.subject_id = ?`;
          params.push(cleanSubjectId);
        } else if (subjectName) {
          offeringQuery += ` AND (UPPER(s.subject_name) = UPPER(?) OR UPPER(s.subject_code) = UPPER(?))`;
          params.push(String(subjectName).trim(), String(subjectName).trim());
        }

        offeringQuery += ` ORDER BY so.subject_offering_id ASC LIMIT 1`;
        const [offeringRows] = await db.execute(offeringQuery, params);
        if (offeringRows.length > 0) {
          cleanOfferingId = offeringRows[0].subject_offering_id;
        }
      } catch (err) {
        console.warn('Could not resolve cleanOfferingId for section:', err.message);
      }
    }

    let sgJoinCondition = `sg.student_id = s.student_id`;
    let queryParams = [];

    if (cleanOfferingId) {
      sgJoinCondition += ` AND sg.subject_offering_id = ?`;
      queryParams.push(cleanOfferingId);
    } else {
      sgJoinCondition += ` AND sg.subject_offering_id IN (SELECT subject_offering_id FROM SUBJECT_OFFERING WHERE section_id = ?)`;
      queryParams.push(cleanSectionId || 1);
    }

    queryParams.push(cleanSectionId || 1);

    const [rows] = await db.execute(
      `SELECT 
         s.student_id AS id,
         s.student_id,
         ss.student_section_id,
         s.LRN AS lrn,
         s.first_name AS firstName,
         s.last_name AS lastName,
         s.middle_name AS middleName,
         s.sex,
         MAX(CASE WHEN UPPER(sg.term) IN ('T1', '1ST TERM', 'QUARTER 1', 'TERM 1', '1', 'QUARTER1', 'TERM1', 'FIRST TERM') AND (sg.mapeh_component IS NULL OR sg.mapeh_component = 'ALL') THEN sg.quarterly_grade END) AS term1,
         MAX(CASE WHEN UPPER(sg.term) IN ('T2', '2ND TERM', 'QUARTER 2', 'TERM 2', '2', 'QUARTER2', 'TERM2', 'SECOND TERM') AND (sg.mapeh_component IS NULL OR sg.mapeh_component = 'ALL') THEN sg.quarterly_grade END) AS term2,
         MAX(CASE WHEN UPPER(sg.term) IN ('T3', '3RD TERM', 'QUARTER 3', 'TERM 3', '3', 'QUARTER3', 'TERM3', 'THIRD TERM') AND (sg.mapeh_component IS NULL OR sg.mapeh_component = 'ALL') THEN sg.quarterly_grade END) AS term3,
         MAX(CASE WHEN UPPER(sg.term) IN ('T1', '1ST TERM', 'QUARTER 1', 'TERM 1', '1', 'QUARTER1', 'TERM1', 'FIRST TERM') AND sg.mapeh_component = 'MA' THEN sg.quarterly_grade END) AS term1_ma,
         MAX(CASE WHEN UPPER(sg.term) IN ('T2', '2ND TERM', 'QUARTER 2', 'TERM 2', '2', 'QUARTER2', 'TERM2', 'SECOND TERM') AND sg.mapeh_component = 'MA' THEN sg.quarterly_grade END) AS term2_ma,
         MAX(CASE WHEN UPPER(sg.term) IN ('T3', '3RD TERM', 'QUARTER 3', 'TERM 3', '3', 'QUARTER3', 'TERM3', 'THIRD TERM') AND sg.mapeh_component = 'MA' THEN sg.quarterly_grade END) AS term3_ma,
         MAX(CASE WHEN UPPER(sg.term) IN ('T1', '1ST TERM', 'QUARTER 1', 'TERM 1', '1', 'QUARTER1', 'TERM1', 'FIRST TERM') AND sg.mapeh_component = 'PEH' THEN sg.quarterly_grade END) AS term1_peh,
         MAX(CASE WHEN UPPER(sg.term) IN ('T2', '2ND TERM', 'QUARTER 2', 'TERM 2', '2', 'QUARTER2', 'TERM2', 'SECOND TERM') AND sg.mapeh_component = 'PEH' THEN sg.quarterly_grade END) AS term2_peh,
         MAX(CASE WHEN UPPER(sg.term) IN ('T3', '3RD TERM', 'QUARTER 3', 'TERM 3', '3', 'QUARTER3', 'TERM3', 'THIRD TERM') AND sg.mapeh_component = 'PEH' THEN sg.quarterly_grade END) AS term3_peh
       FROM STUDENT_SECTION ss
       INNER JOIN STUDENT s ON s.student_id = ss.student_id
       LEFT JOIN STUDENT_GRADE sg ON ${sgJoinCondition}
       WHERE ss.section_id = ?
       GROUP BY ss.student_section_id, s.student_id, s.LRN, s.first_name, s.last_name, s.middle_name, s.sex
       ORDER BY s.last_name ASC, s.first_name ASC`,
      queryParams
    );
    return rows.map((r) => ({
      ...r,
      lrn: decryptLrn(r.lrn),
      LRN: decryptLrn(r.lrn),
      term1: r.term1 !== null && r.term1 !== undefined ? Number(r.term1) : "",
      term2: r.term2 !== null && r.term2 !== undefined ? Number(r.term2) : "",
      term3: r.term3 !== null && r.term3 !== undefined ? Number(r.term3) : "",
      term1_ma: r.term1_ma !== null && r.term1_ma !== undefined ? Number(r.term1_ma) : "",
      term2_ma: r.term2_ma !== null && r.term2_ma !== undefined ? Number(r.term2_ma) : "",
      term3_ma: r.term3_ma !== null && r.term3_ma !== undefined ? Number(r.term3_ma) : "",
      term1_peh: r.term1_peh !== null && r.term1_peh !== undefined ? Number(r.term1_peh) : "",
      term2_peh: r.term2_peh !== null && r.term2_peh !== undefined ? Number(r.term2_peh) : "",
      term3_peh: r.term3_peh !== null && r.term3_peh !== undefined ? Number(r.term3_peh) : "",
    }));
  }
}

module.exports = Section;
