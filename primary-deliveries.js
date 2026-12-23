import { storeSupabase } from "./store-api.js";
const $=s=>document.querySelector(s);
const panel=$("#primaryDeliveriesPanel"), statusNode=$("#primaryDeliveriesStatus");
const fileInput=$("#primaryDeliveriesFile"), importButton=$("#primaryDeliveriesImport");
const searchInput=$("#primaryDeliveryTeacherSearch"), results=$("#primaryDeliveryTeacherResults");
const selectedNode=$("#primaryDeliverySelectedTeacher"), subjectSelect=$("#primaryDeliverySubject");
const gradesNode=$("#primaryDeliveryGrades"), dateInput=$("#primaryDeliveryDate"), saveButton=$("#primaryDeliverySave");
const reportDate=$("#primaryDeliveryReportDate"), reportBody=$("#primaryDeliveryReportBody"), latestNode=$("#primaryDeliveriesLatestImport");
const gradeNames=["الأول","الثاني","الثالث","الرابع","الخامس","السادس"];
const subjectGrades={"عربي":[1,2,3,4,5,6],"رياضة":[1,2,3,4,5,6],"لغة إنجليزية":[1,2,3,4,5,6],"علوم":[4,5,6],"دراسات":[4,5,6]};
let authorized=false, activeImport=null, selectedTeacher=null, searchTimer=null;
const today=()=>new Date().toLocaleDateString("en-CA");
const clean=v=>String(v??"").trim().replace(/\s+/g," ");
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function say(msg,bad=false){if(statusNode){statusNode.textContent=msg;statusNode.style.color=bad?"#a12626":"";}}
async function auth(){
 const {data:{session},error}=await storeSupabase.auth.getSession();if(error)throw error;if(!session?.user)return false;
 const {data:admin,error:adminError}=await storeSupabase.rpc("is_store_admin");
 if(adminError)throw adminError;return admin===true;
}
async function latest(){
 const {data,error}=await storeSupabase.from("primary_delivery_imports").select("id,source_filename,worksheet_name,row_count,imported_at").order("imported_at",{ascending:false}).limit(1).maybeSingle();
 if(error)throw error;activeImport=data||null;
 latestNode.textContent=data?"آخر ملف: "+data.source_filename+" — "+data.row_count+" مدرس — "+new Date(data.imported_at).toLocaleString("ar-EG"):"لم يتم استيراد ملف حتى الآن.";
}
function drawGrades(){
 const arr=subjectGrades[subjectSelect.value]||[];
 gradesNode.innerHTML=arr.map(n=>'<label class="primary-delivery-grade"><input type="checkbox" value="'+n+'"> الصف '+gradeNames[n-1]+'</label>').join("");
}
subjectSelect?.addEventListener("change",drawGrades);
async function doImport(){
 // Re-check the live Supabase session at action time; the module can initialize
 // before the admin login flow finishes persisting its session.
 authorized=await auth();
 if(!authorized)throw Error("جلسة مدير المتجر غير متاحة الآن. حدّث لوحة الإدارة وسجّل الدخول مرة أخرى.");
 if(!activeImport)await latest();
 const file=fileInput.files?.[0];if(!file)throw Error("اختر ملف Excel.");
 if(!/\.xlsx$/i.test(file.name))throw Error("اختر ملف XLSX.");
 if(file.size>5242880)throw Error("الحد الأقصى 5 ميجابايت.");
 if(!window.XLSX)throw Error("مكتبة Excel لم تُحمّل؛ حدّث الصفحة.");
 const wb=window.XLSX.read(await file.arrayBuffer(),{type:"array",cellDates:true});
 const sheet=wb.SheetNames.includes("خط سير صالح")?"خط سير صالح":wb.SheetNames[0];if(!sheet)throw Error("لا توجد ورقة عمل.");
 const matrix=window.XLSX.utils.sheet_to_json(wb.Sheets[sheet],{header:1,raw:true,defval:null});
 const headers=matrix[5]||[], required=["كود المدرس","اسم المدرس","التخصص","الصف","المرحلة"];
 for(const h of required)if(!headers.includes(h))throw Error("عمود أساسي غير موجود: "+h);
 const ix=h=>headers.indexOf(h), rows=[];
 for(let i=6;i<matrix.length;i++){
  const r=matrix[i]||[];if(clean(r[ix("المرحلة")])!=="الابتدائية")continue;
  const teacher=clean(r[ix("اسم المدرس")]);if(!teacher)continue;
  rows.push({source_row:i+1,representative_day:clean(r[0])||null,representative_name:clean(r[1])||null,representative_code:clean(r[2])||null,
   teacher_code:clean(r[ix("كود المدرس")])||null,teacher_name:teacher,phone:r[ix("رقم الهاتف")]==null?null:String(r[ix("رقم الهاتف")]).trim()||null,
   specialty:clean(r[ix("التخصص")])||null,grade_group:clean(r[ix("الصف")])||null,stage:"الابتدائية",
   student_count:Number(r[ix("عدد الطلاب")])||null,administration:clean(r[ix("الاداره")])||null,area:clean(r[ix("القريه او المركز")])||null,
   center:clean(r[ix("عنوان السنتر")])||null,governorate:clean(r[ix("المحافظه")])||null,tier:clean(r[ix("TIer")])||null});
 }
 if(!rows.length)throw Error("لم أجد سجلات للمرحلة الابتدائية.");
 const {data:{session}}=await storeSupabase.auth.getSession(), id=crypto.randomUUID();
 const filename=file.name.replace(/[^\p{L}\p{N}._-]+/gu,"_").slice(0,100)||"teachers.xlsx";
 const path=session.user.id+"/"+id+"/primary-teachers.xlsx";
 say("جارٍ رفع الملف إلى المساحة الخاصة…");
 const up=await storeSupabase.storage.from("primary-promotional-deliveries").upload(path,file,{contentType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",upsert:false});
 if(up.error)throw up.error;
 try{
  const ins=await storeSupabase.from("primary_delivery_imports").insert({id,source_filename:file.name,storage_path:path,worksheet_name:sheet,row_count:rows.length,imported_by:session.user.id});
  if(ins.error)throw ins.error;
  for(let i=0;i<rows.length;i+=100){
   const res=await storeSupabase.from("primary_delivery_teachers").insert(rows.slice(i,i+100).map(r=>({...r,import_id:id})));
   if(res.error)throw res.error;say("تم استيراد بيانات المدرسين "+Math.min(i+100,rows.length)+" من "+rows.length+"…");
  }
 }catch(e){
  await storeSupabase.from("primary_delivery_imports").delete().eq("id",id);
  await storeSupabase.storage.from("primary-promotional-deliveries").remove([path]);throw e;
 }
 await latest();fileInput.value="";say("نجح الاستيراد: "+rows.length+" مدرس. لم تُقرأ أعمدة المخزن أو الجرد ولم تُعدّل.");
}
importButton?.addEventListener("click",async()=>{importButton.disabled=true;try{await doImport();}catch(e){say(e.message||"تعذر الاستيراد.",true);}finally{importButton.disabled=false;}});
function selectTeacher(t){selectedTeacher=t;selectedNode.textContent=t.teacher_name+" — "+(t.specialty||"تخصص غير مسجل")+" — "+(t.administration||"");saveButton.disabled=false;}
async function searchTeachers(q){
 if(!activeImport){results.textContent="استورد ملف المدرسين أولًا.";return;}if(q.length<2){results.replaceChildren();return;}
 const {data,error}=await storeSupabase.from("primary_delivery_teachers").select("id,import_id,teacher_name,teacher_code,phone,specialty,grade_group,administration").eq("import_id",activeImport.id).or("teacher_name.ilike.%"+q+"%,teacher_code.ilike.%"+q+"%").order("teacher_name").limit(12);
 if(error)throw error;results.innerHTML=data.length?data.map(t=>'<button type="button" class="btn secondary" data-id="'+t.id+'">'+esc(t.teacher_name)+" — "+esc(t.specialty||"بدون تخصص")+" — "+esc(t.administration||"")+"</button>").join(""):"لا توجد أسماء مطابقة.";
 results.querySelectorAll("[data-id]").forEach(b=>b.addEventListener("click",()=>selectTeacher(data.find(t=>t.id===b.dataset.id))));
}
searchInput?.addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>searchTeachers(clean(searchInput.value)).catch(e=>say(e.message,true)),250);});
async function saveRows(teacher,subject,grades,date,specialtyUpdated=false){
 const {data:{session}}=await storeSupabase.auth.getSession();
 const rows=grades.map(grade=>({import_id:teacher.import_id,teacher_id:teacher.id,delivery_date:date,subject,grade,recorded_by:session.user.id,specialty_updated:specialtyUpdated}));
 const {data,error}=await storeSupabase.from("primary_delivery_items").upsert(rows,{onConflict:"teacher_id,delivery_date,subject,grade",ignoreDuplicates:true}).select("id");
 if(error)throw error;return data.length;
}
async function manualSave(){
 authorized=await auth();
 if(!authorized||!selectedTeacher)throw Error("جلسة مدير المتجر غير متاحة أو لم يتم اختيار مدرس.");
 const grades=[...gradesNode.querySelectorAll("input:checked")].map(x=>Number(x.value));if(!grades.length)throw Error("حدد صفًا واحدًا على الأقل.");
 const count=await saveRows(selectedTeacher,subjectSelect.value,grades,dateInput.value||today());
 say("تم تسجيل "+count+" تسليم جديد. لم نكرر أي مادة وصف في اليوم نفسه.");await report();
}
saveButton?.addEventListener("click",async()=>{saveButton.disabled=true;try{await manualSave();}catch(e){say(e.message,true);}finally{saveButton.disabled=!selectedTeacher;}});
async function report(){
 if(!activeImport)return;
 const day=reportDate.value||today();
 const daily=await storeSupabase.from("primary_delivery_items")
  .select("id,subject,grade,created_at,primary_delivery_teachers(teacher_name)")
  .eq("import_id",activeImport.id).eq("delivery_date",day)
  .order("created_at",{ascending:false}).limit(501);
 if(daily.error)throw daily.error;
 const dailyRows=daily.data||[], dailyOverflow=dailyRows.length>500;
 const visibleDaily=dailyRows.slice(0,500);
 reportBody.innerHTML=visibleDaily.length?visibleDaily.map(x=>"<tr><td>"+esc(x.primary_delivery_teachers?.teacher_name||"—")+"</td><td>"+esc(x.subject)+"</td><td>"+gradeNames[x.grade-1]+"</td><td>"+new Date(x.created_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})+"</td></tr>").join(""):'<tr><td colspan="4">لا توجد تسليمات في هذا اليوم.</td></tr>';
 if(dailyOverflow)reportBody.insertAdjacentHTML("beforeend",'<tr><td colspan="4">يعرض التقرير أول 500 سجل فقط؛ توجد سجلات إضافية في هذا اليوم.</td></tr>');
 const allRows=[],pageSize=500,maxRows=50000;
 for(let offset=0;offset<maxRows;offset+=pageSize){
  const page=await storeSupabase.from("primary_delivery_items")
   .select("id,subject,grade,teacher_id,primary_delivery_teachers(teacher_name)")
   .eq("import_id",activeImport.id).order("id",{ascending:true})
   .range(offset,offset+pageSize-1);
  if(page.error)throw page.error;
  allRows.push(...(page.data||[]));
  if((page.data||[]).length<pageSize)break;
  if(offset+pageSize>=maxRows){
   const probe=await storeSupabase.from("primary_delivery_items").select("id")
    .eq("import_id",activeImport.id).order("id",{ascending:true}).range(maxRows,maxRows);
   if(probe.error)throw probe.error;
   if((probe.data||[]).length){
    say("تجاوز سجل التسليمات 50,000 سجل؛ لم أعرض إجماليًا جزئيًا حتى لا يكون مضللًا.",true);
    return;
   }
  }
 }
 const totals=new Map();
 for(const item of allRows){const key=item.subject+"|"+item.grade;totals.set(key,(totals.get(key)||0)+1);}
 const byTeacher=new Map();
 for(const item of allRows){const teacher=item.primary_delivery_teachers?.teacher_name||"غير معروف";byTeacher.set(teacher,(byTeacher.get(teacher)||0)+1);}
 const teacherNode=$("#primaryDeliveryTeacherTotals");
 if(teacherNode)teacherNode.innerHTML=[...byTeacher.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],"ar")).map(([name,count])=>"<tr><td>"+esc(name)+"</td><td>"+count+"</td></tr>").join("")||'<tr><td colspan="2">لا توجد تسليمات.</td></tr>';
 const totalNode=$("#primaryDeliveryTotals");
 if(totalNode){
  const rows=[...totals.entries()].sort((a,b)=>a[0].localeCompare(b[0],"ar")).map(([key,count])=>{const [subject,grade]=key.split("|");return "<tr><td>"+esc(subject)+"</td><td>"+gradeNames[Number(grade)-1]+"</td><td>"+count+"</td></tr>";});
  totalNode.innerHTML=rows.length?rows.join(""):'<tr><td colspan="3">لا توجد تسليمات مسجلة حتى الآن.</td></tr>';
 }
 const countNode=$("#primaryDeliveryTotalCount");
 if(countNode)countNode.textContent="إجمالي التسليمات المسجلة: "+allRows.length;
}
$("#primaryDeliveryLoadReport")?.addEventListener("click",()=>report().catch(e=>say(e.message,true)));
function teacherSearchTerm(question){
 let value=clean(question).replace(/^(يا\s*)?توتي[،, ]*/i,"");
 const ignored=new Set(["من","فضلك","لو","سمحتي","ممكن","عايز","عاوز","عايزة","عاوزة","ابحثي","ابحث","دوري","دور","هات","هاتي","اعرضي","اعرض","قوليلي","قولي","عرفيني","عرفني","مين","عن","في","بيانات","بياناته","بياناتها","رقم","تليفون","الهاتف","رقمه","تليفونه","هاتفه","المدرس","مدرس","الأستاذ","الاستاذ","استاذ","أستاذ","المدرسة","مدرسة","سجل","تاريخ","تفاصيل","تسليم","استلم","استلمت","تسلم","ايه","إيه","ماذا","امتى","متى","تسليمات","التسليمات","استلام","الاستلام","آخر","ملف","الحالي"]);
 value=value.split(/\s+/).filter(token=>!ignored.has(token)).join(" ");
 return value.replace(/[^\p{L}\p{N}\s-]/gu," ").replace(/\s+/g," ").trim();
}
async function findTeacher(question){
 if(!activeImport) return {handled:true,reply:"ملف المدرسين غير متاح حاليًا. افتح قسم توزيع الابتدائي وتأكد من استيراد آخر ملف."};
 const term=teacherSearchTerm(question);
 if(term.length<2)return {handled:true,reply:"اكتب اسم المدرس أو كوده حتى أبحث عنه في آخر ملف توزيع."};
 const {data,error}=await storeSupabase.from("primary_delivery_teachers")
  .select("id,import_id,teacher_name,teacher_code,phone,specialty,grade_group,administration,area,center")
  .eq("import_id",activeImport.id)
  .or("teacher_name.ilike.%"+term+"%,teacher_code.ilike.%"+term+"%")
  .order("teacher_name").limit(8);
 if(error)throw error;
 if(!data.length)return {handled:true,reply:"لم أجد تطابقًا مع «"+term+"» في آخر ملف مستورد. جرّب الاسم الثلاثي أو كود المدرس."};
 if(data.length>1)return {handled:true,reply:"وجدت "+data.length+" نتائج محتملة. حدّد الاسم الثلاثي أو كود المدرس حتى لا أعرض بيانات الشخص الخطأ: "+data.map(t=>t.teacher_name+(t.teacher_code?" (كود "+t.teacher_code+")":"")).join("؛ ")};
 const t=data[0];
 const wantsPhone=/(رقم|تليفون|هاتف|موبايل|اتصال)/.test(question);
 const lines=["المدرس: "+t.teacher_name,"الكود: "+(t.teacher_code||"غير مسجل"),"التخصص: "+(t.specialty||"غير مسجل"),"الصفوف: "+(t.grade_group||"غير مسجل"),"الإدارة: "+(t.administration||"غير مسجلة"),"المنطقة: "+(t.area||"غير مسجلة")];
 if(wantsPhone)lines.push("الهاتف: "+(t.phone||"غير مسجل"));
 return {handled:true,reply:lines.join("\n")};
}
async function teacherHistory(question){
 if(!activeImport)return {handled:true,reply:"ملف المدرسين غير متاح حاليًا."};
 const term=teacherSearchTerm(question);
 if(term.length<2)return {handled:true,reply:"اذكر اسم المدرس أو كوده لأراجع سجل تسليماته."};
 const found=await storeSupabase.from("primary_delivery_teachers")
  .select("id,teacher_name,teacher_code").eq("import_id",activeImport.id)
  .or("teacher_name.ilike.%"+term+"%,teacher_code.ilike.%"+term+"%").limit(5);
 if(found.error)throw found.error;
 if(found.data.length!==1)return {handled:true,reply:found.data.length?"وجدت أكثر من مدرس مطابق. اكتب الاسم الثلاثي أو الكود.":"لم أجد المدرس في آخر ملف مستورد."};
 const t=found.data[0];
 const result=await storeSupabase.from("primary_delivery_items")
  .select("delivery_date,subject,grade,created_at").eq("import_id",activeImport.id)
  .eq("teacher_id",t.id).order("delivery_date",{ascending:false}).limit(100);
 if(result.error)throw result.error;
 if(!result.data.length)return {handled:true,reply:"لا توجد تسليمات مسجلة للأستاذ "+t.teacher_name+" حتى الآن."};
 const rows=result.data.map(x=>x.delivery_date+" — "+x.subject+" — الصف "+gradeNames[Number(x.grade)-1]);
 return {handled:true,reply:"سجل تسليمات الأستاذ "+t.teacher_name+" (عدد السجلات: "+rows.length+"):\n"+rows.join("\n")};
}
async function deliverySummary(){
 if(!activeImport)return {handled:true,reply:"ملف المدرسين غير متاح حاليًا."};
 const rows=[],pageSize=500,maxRows=50000;
 for(let offset=0;offset<maxRows;offset+=pageSize){
  const result=await storeSupabase.from("primary_delivery_items")
   .select("id,subject,grade,teacher_id").eq("import_id",activeImport.id)
   .order("id",{ascending:true}).range(offset,offset+pageSize-1);
  if(result.error)throw result.error;
  rows.push(...(result.data||[]));
  if((result.data||[]).length<pageSize)break;
  if(offset+pageSize>=maxRows){
   const probe=await storeSupabase.from("primary_delivery_items").select("id")
    .eq("import_id",activeImport.id).order("id",{ascending:true}).range(maxRows,maxRows);
   if(probe.error)throw probe.error;
   if((probe.data||[]).length)return {handled:true,reply:"تجاوز سجل التسليمات الحد الآمن للقراءة ("+maxRows+" سجل). لم أعرض ملخصًا جزئيًا حتى لا أديك رقمًا مضللًا؛ يلزم تقسيم التقرير حسب التاريخ أو المادة."};
  }
 }
 const total=rows.length,teachers=new Set(rows.map(x=>x.teacher_id)).size;
 const bySubject=new Map();
 for(const x of rows){const k=x.subject+" — الصف "+gradeNames[Number(x.grade)-1];bySubject.set(k,(bySubject.get(k)||0)+1);}
 const lines=[...bySubject.entries()].sort((a,b)=>a[0].localeCompare(b[0],"ar")).map(([k,n])=>k+": "+n);
 return {handled:true,reply:"ملخص تسليمات ملف الابتدائي:\nإجمالي سجلات التسليم: "+total+"\nعدد المدرسين الذين لديهم تسليم مسجل: "+teachers+"\n"+(lines.length?lines.join("\n"):"لا توجد تسليمات مسجلة بعد.")};
}
async function teacherRoster(){
 if(!activeImport)return {handled:true,reply:"لا يوجد ملف توزيع ابتدائي مستورد حاليًا."};
 const {data,error}=await storeSupabase.from("primary_delivery_teachers")
  .select("teacher_name,teacher_code,specialty,administration")
  .eq("import_id",activeImport.id).order("teacher_name").range(0,24);
 if(error)throw error;
 if(!data?.length)return {handled:true,reply:"ملف الابتدائي موجود، لكن لا توجد أسماء مدرسين مقروءة فيه."};
 const total=Number(activeImport.row_count)||data.length;
 const lines=data.map((t,i)=>(i+1)+". "+t.teacher_name+
  (t.teacher_code?" — كود "+t.teacher_code:"")+
  (t.specialty?" — "+t.specialty:"")+
  (t.administration?" — "+t.administration:""));
 return {handled:true,reply:"أسماء المدرسين في آخر ملف توزيع ابتدائي (عرض "+data.length+" من "+total+"):\\n"+lines.join("\\n")+
  (total>data.length?"\\nلإظهار بقية الأسماء، اطلب جزءًا تاليًا أو ابحث بالاسم/الكود.":"")};
}
async function handleCommand(question){
 const q=clean(question);
 // Initialize the private workbook lookup on demand. It must not depend on
 // the separate delivery panel having been opened first.
 if(!authorized)authorized=await auth();
 if(!authorized)return {handled:false};
 if(!activeImport)await latest();
 const historyIntent=/(سجل|تاريخ|تفاصيل).*(استلام|تسليم)|(استلم|استلمت|تسلم).*(ايه|إيه|ماذا|امتى|متى)/.test(q);
 const listIntent=/(هات|اعرض|اكتب|وريني|كشف|قائمة|أسماء|اسماء).*(المدرسين|مدرسين|المعلمين|معلمين)|(المدرسين|مدرسين|المعلمين|معلمين).*(أسماء|اسماء|كشف|قائمة)/.test(q);
 const sheetIntent=/(شيت|ملف).*(ابتدائي|المدرسين)|(ابتدائي).*(شيت|ملف)/.test(q);
 const lookupIntent=/(ابحث|دور|هات|اعرض|بيانات|مين|رقم|اسم).*(مدرس|المدرس|المدرسين|مدرسين|أستاذ|استاذ|مدرسة)/.test(q)||/(رقم|تليفون|هاتف|بيانات|اسم).*(مدرس|أستاذ)/.test(q);
 const summaryIntent=/(إجمالي|اجمالي|ملخص|تقرير|عدد).*(التسليم|التسليمات|الاستلام|المدرسين)/.test(q);
 if(listIntent)return await teacherRoster();
 if(sheetIntent&&activeImport)return {handled:true,reply:"ملف توزيع الابتدائي الحالي: "+activeImport.source_filename+"\\nعدد صفوف المدرسين المستوردة: "+(activeImport.row_count||"غير محدد")+"\\nتاريخ الاستيراد: "+new Date(activeImport.imported_at).toLocaleString("ar-EG")+"\\nأقدر أعرض أسماء المدرسين أو أبحث عن مدرس بالاسم أو الكود أو أراجع سجل تسليماته. قل لي مثلًا: اعرض أسماء المدرسين."};
 if(historyIntent)return await teacherHistory(q);
 if(lookupIntent)return await findTeacher(q);
 if(summaryIntent)return await deliverySummary();
 if(!activeImport&&/(مدرس|تسليم|استلام|توزيع)/.test(q))return {handled:true,reply:"بيانات توزيع الابتدائي غير جاهزة الآن؛ لا يوجد ملف مستورد نشط أبحث فيه."};
 if(!/(استلم|استلمت|تسلم|تسليم)/.test(q))return {handled:false};
 const choices=[["لغة إنجليزية",/(انجليزي|إنجليزي|الانجليزية|الإنجليزية)/],["رياضة",/(رياضة|رياضيات)/],["علوم",/علوم/],["دراسات",/دراسات/],["عربي",/(عربي|اللغة العربية)/]];
 const found=choices.find(x=>x[1].test(q));if(!found)return {handled:true,reply:"حدّد المادة بوضوح: عربي أو رياضة أو لغة إنجليزية أو علوم أو دراسات."};
 const subject=found[0],regs=[/(اولى|أولى|الأولى|الاولى|الأول|الاول|اول|1|١)/,/(تانية|ثانية|الثانية|التانية|الثاني|التاني|2|٢)/,/(تالتة|ثالثة|الثالثة|التالتة|الثالث|التالت|3|٣)/,/(رابعة|الرابعة|الرابع|4|٤)/,/(خامسة|الخامسة|الخامس|5|٥)/,/(سادسة|السادسة|السادس|6|٦)/];
 const grades=regs.map((r,i)=>r.test(q)?i+1:null).filter(Boolean).filter(n=>(subjectGrades[subject]||[]).includes(n));
 if(!grades.length)return {handled:true,reply:"حدّد الصفوف بوضوح؛ العلوم والدراسات متاحتان للصفوف الرابع والخامس والسادس."};
 const name=teacherSearchTerm(q).replace(/(استلمت|استلم|تسلم|تسليم|استلام|انجليزي|إنجليزي|الانجليزية|الإنجليزية|رياضة|رياضيات|علوم|دراسات|عربي|اللغة العربية|اولى|أولى|الأولى|الاولى|الأول|الاول|اول|تانية|ثانية|الثانية|التانية|الثاني|التاني|تالتة|ثالثة|الثالثة|التالتة|الثالث|التالت|رابعة|الرابعة|الرابع|خامسة|الخامسة|الخامس|سادسة|السادسة|السادس|[0-9٠-٩])/g," ").replace(/\s+/g," ").trim();
 if(name.length<3)return {handled:true,reply:"اكتب اسم المدرس بوضوح، مثل: الأستاذ أحمد محمد استلم عربي أولى وتانية."};
 const {data,error}=await storeSupabase.from("primary_delivery_teachers").select("id,import_id,teacher_name,teacher_code,specialty").eq("import_id",activeImport.id).or("teacher_name.ilike.%"+name+"%,teacher_code.ilike.%"+name+"%").limit(5);
 if(error)throw error;
 if(data.length!==1)return {handled:true,reply:data.length?"وجدت أكثر من مدرس مطابق. استخدم الاسم الثلاثي أو كود المدرس حتى لا أسجل للشخص الخطأ.":"لم أجد المدرس «"+name+"» في آخر ملف مستورد."};
 const t=data[0],list=grades.map(n=>gradeNames[n-1]).join(" و");
 const ok=window.confirm("تأكيد التسليم؟\nالمدرس: "+t.teacher_name+"\nالمادة: "+subject+"\nالصفوف: "+list+"\nالتاريخ: "+today());
 if(!ok)return {handled:true,reply:"تمام، لم أسجل أي بيانات."};
 const count=await saveRows(t,subject,grades,today(),false);await report();
 return {handled:true,reply:"تم تسجيل "+count+" تسليم جديد للأستاذ "+t.teacher_name+" — "+subject+" "+list+(count<grades.length?"، والصفوف المسجلة مسبقًا لم تتكرر.":".")};
}
async function initialize(){
 if(!panel||panel.hidden)return;
 try{authorized=await auth();if(!authorized){say("القسم متاح بعد PIN والتحقق بالبصمة.",true);return;}
 dateInput.value=today();reportDate.value=today();drawGrades();await latest();if(activeImport)await report();say("تم التحقق من صلاحية المدير. الملفات محفوظة في مساحة خاصة.");}
 catch(e){authorized=false;say(e.message||"تعذر تهيئة القسم.",true);}
}
const observer=new MutationObserver(()=>{if(panel&&!panel.hidden)initialize();});
const main=$("#adminMain");if(main)observer.observe(main,{attributes:true,attributeFilter:["hidden"]});
window.primaryDeliveries={handleCommand:handleCommand,refresh:initialize};
