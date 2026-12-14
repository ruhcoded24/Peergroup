import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CERTIFICATE_AI_DISCLAIMER,
  computeRubricCredits,
} from './certificateRubric.ts';
import {
  computeCertificateFingerprint,
  detectDuplicateCertificate,
  evaluateCertificateWithAI,
} from '../server/certificateEvaluator.ts';
import type { PeerCertificate } from './phase2.ts';

test('computeRubricCredits maps hours and assessment into whole-credit bands', () => {
  assert.equal(
    computeRubricCredits({ durationHours: 2, hasAssessment: false, substantialAdvancedWork: false }),
    1
  );
  assert.equal(
    computeRubricCredits({ durationHours: 8, hasAssessment: true, substantialAdvancedWork: false }),
    2
  );
  assert.equal(
    computeRubricCredits({ durationHours: 18, hasAssessment: true, substantialAdvancedWork: false }),
    3
  );
  assert.equal(
    computeRubricCredits({ durationHours: 32, hasAssessment: true, substantialAdvancedWork: false }),
    4
  );
  assert.equal(
    computeRubricCredits({ durationHours: 40, hasAssessment: true, substantialAdvancedWork: true }),
    5
  );
  assert.equal(
    computeRubricCredits({ durationHours: null, hasAssessment: true, substantialAdvancedWork: false }),
    null
  );
});

test('detectDuplicateCertificate flags matching file fingerprint and certificate ID while ignoring self re-eval', () => {
  const sampleBuf = Buffer.from('certificate-bytes-123');
  const fp = computeCertificateFingerprint(sampleBuf);
  const existing: PeerCertificate[] = [
    {
      id: 'cert-1',
      title: 'Cloud Foundations',
      issuer: 'AWS',
      issuedDate: '2026-10-01',
      fileUrl: '/uploads/cert-1.pdf',
      fileName: 'cert-1.pdf',
      mimeType: 'application/pdf',
      certificateId: 'AWS-9988',
      contentFingerprint: fp,
    },
  ];

  const byFp = detectDuplicateCertificate({
    candidateFingerprint: fp,
    existingCertificates: existing,
  });
  assert.ok(byFp);
  assert.equal(byFp.existingId, 'cert-1');

  const byId = detectDuplicateCertificate({
    candidateCertificateId: 'aws-9988',
    existingCertificates: existing,
  });
  assert.ok(byId);
  assert.equal(byId.existingId, 'cert-1');

  const selfReEval = detectDuplicateCertificate({
    candidateFingerprint: fp,
    candidateCertificateId: 'AWS-9988',
    existingCertificates: existing,
    excludeCertId: 'cert-1',
  });
  assert.equal(selfReEval, null);
});

test('evaluateCertificateWithAI enforces Needs more evidence when duration or verification is missing', async () => {
  const res = await evaluateCertificateWithAI(
    {
      buffer: Buffer.from('fake-img'),
      mimeType: 'image/png',
      fileName: 'webinar.png',
      departmentOrCourse: 'Computer Science',
      existingCertificates: [],
    },
    {
      geminiEvaluateFn: async () =>
        JSON.stringify({
          learnerName: 'not provided',
          courseOrEvent: 'Intro Webinar',
          issuer: 'Community Tech',
          issueDate: '2026-11-02',
          durationHours: null,
          durationLabel: 'not provided',
          certificateId: 'not provided',
          verificationUrl: 'not provided',
          assessmentType: 'not provided',
          hasAssessment: false,
          substantialAdvancedWork: false,
          issuerAssessable: true,
          durationConsistent: true,
          confidence: 'low',
          criteriaBreakdown: [],
          missingEvidence: ['Duration in hours not shown'],
        }),
    }
  );

  assert.equal(res.extracted.learnerName, 'not provided');
  assert.equal(res.extracted.certificateId, 'not provided');
  assert.equal(res.evaluation.status, 'Needs more evidence');
  assert.equal(res.evaluation.suggestedCredits, null);
  assert.equal(res.evaluation.criteriaBreakdown.length, 5);
  assert.equal(res.evaluation.aiNotice, CERTIFICATE_AI_DISCLAIMER);
});

test('evaluateCertificateWithAI returns Suggested whole credits when rubric criteria and ID/URL are satisfied', async () => {
  const res = await evaluateCertificateWithAI(
    {
      buffer: Buffer.from('valid-course-cert'),
      mimeType: 'application/pdf',
      fileName: 'algorithms.pdf',
      departmentOrCourse: 'Computer Science',
      existingCertificates: [],
    },
    {
      fetchFn: async () => new Response(null, { status: 200 }),
      geminiEvaluateFn: async () =>
        JSON.stringify({
          learnerName: 'Ruhani Layal',
          courseOrEvent: 'Algorithms & Graph Theory',
          issuer: 'Stanford Online',
          issueDate: '2026-09-15',
          durationHours: 20,
          durationLabel: '20 hours',
          certificateId: 'STF-2026-771',
          verificationUrl: 'https://verify.stanford.edu/STF-2026-771',
          assessmentType: 'Proctored exam and programming assignments',
          hasAssessment: true,
          substantialAdvancedWork: false,
          issuerAssessable: true,
          durationConsistent: true,
          confidence: 'high',
          criteriaBreakdown: [
            { criterion: 'hoursAndEffort', status: 'met', reasoning: '20 hours documented.' },
            { criterion: 'assessment', status: 'met', reasoning: 'Includes exam and coding labs.' },
            { criterion: 'relevance', status: 'met', reasoning: 'Core CS topic.' },
            { criterion: 'issuerCredibility', status: 'met', reasoning: 'Recognized university.' },
            { criterion: 'verification', status: 'met', reasoning: 'Verification URL and ID provided.' },
          ],
          missingEvidence: [],
        }),
    }
  );

  assert.equal(res.evaluation.status, 'Suggested');
  assert.equal(res.evaluation.suggestedCredits, 3);
  assert.equal(res.evaluation.verificationStatus, 'verified_url_present');
  assert.equal(res.evaluation.confidence, 'high');
});
