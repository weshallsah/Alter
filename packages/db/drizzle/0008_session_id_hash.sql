-- Session rows now hold sha256 of the cookie's id; rows holding raw ids can never match again.
DELETE FROM "sessions";
