const recordAssignment = async (booking) => {
 if (!booking.nurseId) return;
 const {getPricing} = require('../services/appSettingsService');
 const pricing = await getPricing();
 const meters = Math.max(0,Number(booking.distanceMeters || 0));
 const excessKm = Math.max(0, meters/1000 - Number(pricing.freeKm || 0));
 booking.excessKm = excessKm;
 booking.assignmentHistory = booking.assignmentHistory || [];
 const last = booking.assignmentHistory[booking.assignmentHistory.length-1];
 if(last && String(last.nurseId) === String(booking.nurseId) && last.status === 'pending') return;
 booking.assignmentHistory.push({nurseId:booking.nurseId,assignedAt:new Date(),distanceMeters:meters,excessKm,distanceFee:Number(booking.distanceFee||0),status:'pending'});
};
const finishAssignment = (booking, status) => {
 const last = (booking.assignmentHistory || [])[booking.assignmentHistory?.length-1];
 if(last && String(last.nurseId)===String(booking.nurseId)) {last.status=status;last.respondedAt=new Date();}
};
module.exports = {recordAssignment,finishAssignment};
