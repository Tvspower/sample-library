-- Klank's shared library: sounds that are online, and only come to this computer when they are used.
-- One row while it is turned on. The hash is empty until its list was added completely.
CREATE TABLE shared_library (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    list_sha256 TEXT,
    -- The address that the paths of the packs belong to.
    downloads TEXT
) STRICT;

-- Large files online that hold many sounds each.
CREATE TABLE shared_packs (
    number INTEGER PRIMARY KEY,
    originals TEXT NOT NULL,
    previews TEXT NOT NULL
) STRICT;

-- Where a sound lies in its packs, in bytes.
CREATE TABLE shared_sounds (
    sample_id INTEGER PRIMARY KEY REFERENCES samples (id) ON DELETE CASCADE,
    pack INTEGER NOT NULL REFERENCES shared_packs (number),
    original_start INTEGER NOT NULL,
    original_size INTEGER NOT NULL,
    preview_start INTEGER NOT NULL,
    preview_size INTEGER NOT NULL
) STRICT;
