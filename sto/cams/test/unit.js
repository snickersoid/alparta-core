// unit: ONVIF parsing and address protection.  node test/unit.js
const assert = require('assert'), o = require('../onvif');
const profiles = '<trt:GetProfilesResponse><trt:Profiles token="Profile_1" fixed="true"/><trt:Profiles token="Profile_2"/></trt:GetProfilesResponse>';
assert.deepStrictEqual(o.parseProfiles(profiles), ['Profile_1', 'Profile_2']);
assert.strictEqual(o.parseUri('<trt:MediaUri><tt:Uri>rtsp://10.0.0.5:554/s?a=1&amp;b=2</tt:Uri></trt:MediaUri>'), 'rtsp://10.0.0.5:554/s?a=1&b=2');
assert.ok(/PasswordDigest/.test(o.header('admin', 'pw')) && o.header('', '') === '');
console.log('unit OK');
