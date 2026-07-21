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

created_at DATETIME DEFAULT CURRENT_TIMESTAMP

);