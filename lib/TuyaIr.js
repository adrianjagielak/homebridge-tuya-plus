// The commands a Tuya Wi-Fi IR blaster (category wnykq, such as the S06 and S09
// hubs) takes on its ir_send data point, 201 on these models.

// Sends a code as the blaster reports it while learning: the pulse train as
// little-endian uint16 microsecond durations, mark first, in base64.
function irSendLearnedCommand(code) {
    return JSON.stringify({control: 'send_ir', head: '', key1: '1' + code, type: 0, delay: 300});
}

// Learning: after STUDY the blaster reports the next code it receives on its
// ir_study_code data point (202), once. To learn another code, leave study mode
// with STUDY_EXIT and enter it again.
const STUDY = JSON.stringify({control: 'study'});
const STUDY_EXIT = JSON.stringify({control: 'study_exit'});

module.exports = {irSendLearnedCommand, STUDY, STUDY_EXIT};
