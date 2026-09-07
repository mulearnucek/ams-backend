import mongoose from "mongoose";


const { Schema, model } = mongoose;

const gradeSheetSchema = new Schema(
    {
        _id : { type: String, default: () => new mongoose.Types.ObjectId().toString() },
        batch : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Batch",
            required: true,
        },
        subject : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Subject",
            required: true,
        },
        created_by : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        shared_with: [
            {
                user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
                access: { type: String, enum: ["view", "edit"], default: "view" },
            },
        ],
        published : { type: Boolean, required: true, default: false },
        published_at : { type: Date },
        sem : { type: String },
    },
    { collection: "grade_sheet", timestamps: true }
);

gradeSheetSchema.index({ batch: 1, subject: 1 }, { unique: true });

export const gradeEntrySubSchema = new Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        mark: { type: Number, required: true },
        is_absent: { type: Boolean, required: true, default: false },
        remarks: { type: String },
        updated_at: { type: Date, default: Date.now },
    },
    { _id: false }
);

const gradeFieldSchema = new Schema(
    {
        _id : { type: String, default: () => new mongoose.Types.ObjectId().toString() },
        grade_sheet : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "GradeSheet",
            required: false,
        },
        batch : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Batch",
            required: false,
        },
        subject : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Subject",
            required: false,
        },
        type : {
			type: String,
			required: true,
			enum: ["exam", "assignment", "practical" , "attendance", "moderation"]
		},
        name: { type: String, required: true },
        total_mark : {
            type: Number,
            required: function (this: { type: string }) {
                return this.type !== "moderation";
            },
        },
        weightage : { type: Number, required: true },
        published : { type: Boolean, required: false, default: false },
        value : {
            type : String,
            required : false,
        },
        // Only meaningful for type="assignment" — the assignment's brief/instructions.
        description : {
            type : String,
            required : false,
        },
        // Only meaningful for type="assignment" — when marks are due; purely informational,
        // does not gate mark entry (teachers can still enter marks after this date).
        due_date : {
            type : Date,
            required : false,
        },
        entries : {
            type: [gradeEntrySubSchema],
            default: [],
        },
    },
    { collection: "grade_field", timestamps: true },
);

gradeFieldSchema.index({ "entries.user": 1 });

gradeFieldSchema.pre('save', function(next) {
    if (this.type != "moderation") {
       this.value = "";
    }

    if(this.type === "moderation" && (this.value === null || this.value === undefined || this.value === "")) {
        return next(new Error("Value is required for moderation type"));
    }

    if (this.type != "assignment") {
        this.description = undefined;
        this.due_date = undefined;
    }

    if (this.type === "moderation") {
        this.total_mark = undefined;
        this.weightage = 0;
    }

    next();
});


const gradeEntrySchema = new Schema(
    {
        _id : { type: String, default: () => new mongoose.Types.ObjectId().toString() },
        user : {
            type: mongoose.Schema.Types.ObjectId, 
            ref: "User", 
            required:true,
        },
        grade_field : {
            type: mongoose.Schema.Types.ObjectId,
            ref: "GradeField",
            required:true,
        },
        mark : {type:Number,reuired:true},
        is_absent : {type: Boolean,required:true},
        remarks : { type: String },
        updated_at : { type: Date, required: true },
    },
    { collection: "grade_entry" },
);  


const GradeSheet = model("GradeSheet", gradeSheetSchema);
const GradeField = model("GradeField", gradeFieldSchema);
const GradeEntry = model("GradeEntry", gradeEntrySchema);

export { GradeSheet, GradeField, GradeEntry };