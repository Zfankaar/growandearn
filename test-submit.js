const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Find a png file
const files = fs.readdirSync('uploads');
const pngFile = files.find(f => f.endsWith('.png') || f.endsWith('.jpg'));

if (!pngFile) {
    console.log("No image found in uploads to test with.");
    // Create a dummy image
    const dummyPath = path.join('uploads', 'dummy.png');
    fs.writeFileSync(dummyPath, "dummy image content");
}

const targetFile = pngFile ? path.join('uploads', pngFile) : path.join('uploads', 'dummy.png');
const fileData = fs.readFileSync(targetFile);

const boundary = '----WebKitFormBoundary' + crypto.randomBytes(8).toString('hex');
const reqData = [
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="username"\r\n\r\n'),
    Buffer.from('khannn\r\n'),
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="availableTaskId"\r\n\r\n'),
    Buffer.from('1\r\n'),
    Buffer.from('--' + boundary + '\r\n'),
    Buffer.from('Content-Disposition: form-data; name="screenshot"; filename="test.png"\r\n'),
    Buffer.from('Content-Type: image/png\r\n\r\n'),
    fileData,
    Buffer.from('\r\n--' + boundary + '--\r\n')
];

let len = 0;
reqData.forEach(b => len += b.length);

const options = {
    hostname: 'localhost',
    port: 3000,
    path: '/api/tasks/submit',
    method: 'POST',
    headers: {
        'Content-Type': 'multipart/form-data; boundary=' + boundary,
        'Content-Length': len
    }
};

const req = http.request(options, (res) => {
    let raw = '';
    res.on('data', chunk => raw += chunk);
    res.on('end', () => console.log('STATUS:', res.statusCode, 'DATA:', raw));
});

req.on('error', e => console.error(e));
reqData.forEach(b => req.write(b));
req.end();
