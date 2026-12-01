import { createHash } from "node:crypto";
import dotenv from "dotenv";
import moment from "moment-timezone";
import mongoose from "mongoose";
import QRCode from "qrcode";
import Attendance from "./models/attendanceModel.js";
import Class from "./models/classModel.js";
import Staff from "./models/staffModel.js";
import Student from "./models/studentModel.js";

dotenv.config();

const staffProfiles = [
  { name: "Ayesha Khan", role: "teacher", education: "M.Ed", salary: 42000 },
  { name: "Bilal Ahmed", role: "teacher", education: "B.Ed", salary: 38000 },
  { name: "Sana Malik", role: "teacher", education: "M.Sc", salary: 45000 },
  { name: "Omar Hussain", role: "teacher", education: "B.Sc", salary: 40000 },
  { name: "Farah Iqbal", role: "principal", education: "M.Phil", salary: 68000 },
  { name: "Imran Raza", role: "security guard", education: "Matric", salary: 26000 },
  { name: "Nadia Saeed", role: "peon", education: "Matric", salary: 24000 },
];

const studentNames = [
  ["Hiba", "Ali", "Maham", "Hamza", "Amna", "Zain"],
  ["Noor", "Ayan", "Eman", "Saad", "Anaya", "Usman"],
  ["Maryam", "Ibrahim", "Fatima", "Talha", "Zoya", "Rayyan"],
  ["Iqra", "Yusuf", "Areeba", "Ahmed", "Amina", "Daniyal"],
];

const guardians = [
  "Kamran Khan", "Naveed Ahmed", "Sajid Malik",
  "Waqas Hussain", "Tariq Iqbal", "Faisal Saeed",
];

const demoContact = "Demo contact";
const demoAddress = "Demo address, Faisalabad";

function demoId(key) {
  const hex = createHash("sha256").update(`alfalah-demo/${key}`).digest("hex");
  return new mongoose.Types.ObjectId(hex.slice(0, 24));
}

function feeVoucher(studentId, feeType, amount, period, paymentDate, status, details) {
  const isPaid = status === 0;
  const isPartial = status === 1;
  const paidAmount = isPaid ? amount : isPartial ? Math.round(amount * 0.4) : 0;
  return {
    feeType,
    amount,
    details,
    month: feeType === "monthly" ? period.month() + 1 : undefined,
    year: feeType === "admission" ? undefined : period.year(),
    voucherNumber: `DEMO-${feeType.toUpperCase()}-${period.format("YYYYMM")}-${studentId}`,
    isPaid,
    paidAmount,
    remainingAmount: amount - paidAmount,
    paymentDate: isPaid ? paymentDate : undefined,
    partialPayments: isPartial ? [{
      amount: paidAmount,
      date: paymentDate,
      receivedBy: "Demo Office",
      paymentMethod: "Cash",
    }] : [],
    createdAt: period.toDate(),
  };
}

async function insertMissing(Model, documents, match = ({ _id }) => ({ _id })) {
  const { upsertedCount } = await Model.collection.bulkWrite(
    documents.map((doc) => ({
      updateOne: {
        filter: match(doc),
        update: { $setOnInsert: { ...doc.toObject(), __v: 0 } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return upsertedCount;
}

async function seedDemo() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required.");

  const today = moment().tz("Asia/Karachi");
  const months = [0, 1, 2].map((offset) => today.clone().subtract(offset, "months").startOf("month"));
  const enrollment = months[2];
  const paperFundPeriod = moment.max(today.clone().startOf("year"), enrollment);

  const staff = staffProfiles.map((profile, index) => new Staff({
    ...profile,
    _id: demoId(`staff/${profile.name}`),
    name: `${profile.name} (Demo)`,
    phone: demoContact,
    address: demoAddress,
    // The dashboard counts staff marked active.
    active: true,
    salaryHistory: months.filter((_, offset) => offset > 0 || index % 2 === 0).map((period) => ({
      month: period.month() + 1,
      year: period.year(),
      amount: profile.salary,
      isPaid: true,
      paymentDate: moment.min(today, period.clone().date(5)).toDate(),
    })),
    createdAt: enrollment.toDate(),
    updatedAt: today.toDate(),
  }, undefined, { strict: false }));

  const classes = ["KG", "1", "2", "3"].map((grade, index) => new Class({
    _id: demoId(`class/${grade}`),
    grade,
    section: "Demo",
    roomNumber: `D-10${index + 1}`,
    inCharge: staff[index].name,
    studentCount: studentNames[index].length,
  }));

  const students = await Promise.all(classes.flatMap((schoolClass, classIndex) =>
    studentNames[classIndex].map(async (firstName, index) => {
      const position = classIndex * guardians.length + index + 1;
      const studentId = `DEMO-${String(position).padStart(3, "0")}`;
      const guardianName = guardians[index];
      const lastName = guardianName.split(" ").at(-1);
      const recentPayment = today.clone().subtract(position % 6, "days");
      const admissionDetails = { admissionFee: 2500, annualCharges: 1000, securityCard: 200 };
      const feeHistory = months.map((period, offset) => {
        const paymentDate = offset === 2
          ? period.clone().date(8 + position % 12)
          : moment.max(recentPayment, period);
        return feeVoucher(
          studentId, "monthly", 1800 + 200 * classIndex, period, paymentDate.toDate(),
          (index + offset) % 3,
        );
      });
      feeHistory.push(
        feeVoucher(studentId, "admission", 3700, enrollment, recentPayment.toDate(),
          (index + 1) % 3, admissionDetails),
        feeVoucher(studentId, "annual", 650, paperFundPeriod,
          moment.max(recentPayment, paperFundPeriod).toDate(), (index + 2) % 3),
      );

      return new Student({
        _id: demoId(`student/${studentId}`),
        studentId,
        name: `${firstName} ${lastName} (Demo)`,
        classId: schoolClass._id,
        guardianName,
        guardianPhone: demoContact,
        address: demoAddress,
        gender: index % 2 === 0 ? "Female" : "Male",
        rollNumber: index + 1,
        qrCode: await QRCode.toDataURL(studentId),
        feeHistory,
        createdAt: enrollment.toDate(),
        updatedAt: today.toDate(),
      });
    }),
  ));

  const classNames = new Map(classes.map((item) => [String(item._id), `${item.grade} - ${item.section}`]));
  const schoolDays = Array.from({ length: 7 }, (_, offset) => today.clone().subtract(offset, "days"))
    .filter((day) => day.isoWeekday() <= 5)
    .slice(0, 4);
  const attendance = schoolDays.flatMap((day, dayIndex) => students.flatMap((student, index) => {
    const date = day.format("YYYY-MM-DD");
    const status = (index + dayIndex) % 6 === 0 ? "Absent" : "Present";
    if (day.isSame(today, "day") && status === "Absent") return [];

    return [new Attendance({
      _id: demoId(`attendance/${student.studentId}/${date}`),
      studentId: student.studentId,
      studentName: student.name,
      className: classNames.get(String(student.classId)),
      date,
      time: moment.min(today, day.clone().startOf("day").hour(8).minute(index)).format("HH:mm:ss"),
      status,
    })];
  }));

  await Promise.all([...classes, ...staff, ...students, ...attendance].map((doc) => doc.validate()));
  await mongoose.connect(process.env.MONGODB_URI, {
    autoCreate: false,
    autoIndex: false,
    serverSelectionTimeoutMS: 5000,
  });

  const classesAdded = await insertMissing(Class, classes);
  const staffAdded = await insertMissing(Staff, staff);
  const studentsAdded = await insertMissing(Student, students);
  const attendanceAdded = await insertMissing(
    Attendance, attendance, ({ studentId, date }) => ({ studentId, date }),
  );

  console.log(`Demo classes added: ${classesAdded}`);
  console.log(`Demo staff added: ${staffAdded}`);
  console.log(`Demo students added: ${studentsAdded}`);
  console.log(`Demo attendance records added: ${attendanceAdded}`);
}

try {
  await seedDemo();
} catch (error) {
  console.error(`Demo seed failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
