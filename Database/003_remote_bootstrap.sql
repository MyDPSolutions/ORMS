-- Remote ORMS bootstrap for public application intake
-- Safe for an empty D1 database. Creates only missing tables/indexes and seeds 16 Orchard View Drive.

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT,
  province TEXT,
  rent INTEGER,
  bedrooms INTEGER,
  bathrooms INTEGER,
  status TEXT DEFAULT 'Available',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT,
  value TEXT
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER,
  first_name TEXT,
  last_name TEXT,
  email TEXT,
  phone TEXT,
  status TEXT DEFAULT 'Submitted',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  application_number TEXT,
  source TEXT DEFAULT 'Manual',
  submitted_at TEXT,
  date_of_birth TEXT,
  credit_authorized INTEGER DEFAULT 0,
  applicant_signature TEXT,
  payload_json TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_application_number
ON applications(application_number)
WHERE application_number IS NOT NULL;

INSERT INTO properties (name,address,city,province,rent,bedrooms,bathrooms,status)
SELECT '16 Orchard View Drive','16 Orchard View Drive','Trenton','Ontario',2000,3,1,'Available'
WHERE NOT EXISTS (
  SELECT 1 FROM properties
  WHERE lower(address)=lower('16 Orchard View Drive')
     OR lower(name)=lower('16 Orchard View Drive')
);
