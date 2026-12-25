// CAS keeps delayed mail callbacks from modifying a newer challenge.
export const activateChallenge = `local raw=redis.call('GET',KEYS[1]); if not raw then return 0 end; local value=cjson.decode(raw); if value.version~=ARGV[1] then return 0 end; value.ready=true; redis.call('SET',KEYS[1],cjson.encode(value),'KEEPTTL'); return 1`;
export const discardChallenge = `local raw=redis.call('GET',KEYS[1]); if raw and cjson.decode(raw).version==ARGV[1] then return redis.call('DEL',KEYS[1]) end; return 0`;
