-- CHECKED_IN is an explicit operational state between confirmation and completion.
-- PostgreSQL enum additions are forward-compatible and preserve all existing rows.
ALTER TYPE "AppointmentStatus" ADD VALUE IF NOT EXISTS 'CHECKED_IN' AFTER 'CONFIRMED';
