import { createHash } from 'node:crypto';

function unitId(value) {
  if (typeof value !== 'string' || !/^ch-[0-9]{2,5}$/.test(value)) {
    throw new Error('Use a chapter ID like ch-05');
  }
  return value;
}

function json(text) {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

export function digest(text) {
  return text === null ? null : createHash('sha256').update(text).digest('hex');
}

function validText(value) {
  return typeof value === 'string' && !!value.trim() && value.length <= 2000;
}

export function checkedResume(value) {
  if (!value || !validText(value.section) || !validText(value.nextAction)) throw new Error('Invalid resume');
  return { activeUnit: unitId(value.activeUnit), section: value.section, nextAction: value.nextAction };
}

export function parseIndex(text) {

  if (text === null) return null;
  const state = json(text);
  if (state?.schemaVersion !== 1) throw new Error('Unsupported state.json schema version');
  checkedResume(state);
  if (!Number.isSafeInteger(state.revision) || state.revision < 0 ||
      typeof state.updatedAt !== 'string' || !Number.isFinite(Date.parse(state.updatedAt))) {
    throw new Error('Invalid state.json revision or timestamp');
  }
  return state;
}

export function checkRequest(request) {
  if (!request || !['teaching', 'assessment'].includes(request.kind)) {
    throw new Error('Checkpoint kind must be teaching or assessment');
  }
  unitId(request.unit);
  const expected = request.expectedUnitDigest;
  if (expected !== null && (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected))) {
    throw new Error('An expectedUnitDigest returned by inspect is required');
  }
  if (typeof request.unitMarkdown !== 'string' || !request.unitMarkdown.trim() ||
      Buffer.byteLength(request.unitMarkdown) > 100_000) throw new Error('Invalid chapter Markdown');
  if (request.kind === 'assessment') {
    if (request.resume !== undefined || request.expectedRevision !== undefined) {
      throw new Error('Assessment cannot change the teaching index');
    }
    return;
  }
  checkedResume(request.resume);
  if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0) {
    throw new Error('An expectedRevision returned by inspect is required');
  }
}


