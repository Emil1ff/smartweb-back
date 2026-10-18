import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  EndCareTeamAssignmentDto,
  UpsertPatientProfileDto,
  UpsertPractitionerProfileDto,
} from '@/modules/smart-care/dto/smart-care.dto';

describe('SmartCare DTO normalization', () => {
  it('trims clinical identifiers before applying their database-aligned constraints', async () => {
    const patient = plainToInstance(UpsertPatientProfileDto, {
      version: 0,
      medicalRecordNumber: '  PAT-001  ',
    });
    const practitioner = plainToInstance(UpsertPractitionerProfileDto, {
      version: 0,
      practitionerNumber: '  PRC-001  ',
      licenseNumber: '  LIC-001  ',
      specialty: '  Cardiology  ',
    });

    await expect(validate(patient)).resolves.toHaveLength(0);
    await expect(validate(practitioner)).resolves.toHaveLength(0);
    expect(patient.medicalRecordNumber).toBe('PAT-001');
    expect(practitioner).toMatchObject({
      practitionerNumber: 'PRC-001',
      licenseNumber: 'LIC-001',
      specialty: 'Cardiology',
    });
  });

  it('rejects text fields that are empty after trimming', async () => {
    const practitioner = plainToInstance(UpsertPractitionerProfileDto, {
      version: 0,
      specialty: '   ',
    });
    const assignmentEnd = plainToInstance(EndCareTeamAssignmentDto, {
      version: 1,
      reason: '   ',
    });

    await expect(validate(practitioner)).resolves.not.toHaveLength(0);
    await expect(validate(assignmentEnd)).resolves.not.toHaveLength(0);
  });
});
