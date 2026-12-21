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
function selectTeacher(t){selectedTeacher=t;const students=Number(t.student_count)>0?Number(t.student_count).toLocaleString("ar-EG"):"غير مسجل";selectedNode.textContent=t.teacher_name+" — "+(t.specialty||"تخصص غير مسجل")+" — "+(t.administration||"")+" — عدد الطلاب: "+students;saveButton.disabled=false;}
async function searchTeachers(q){
 if(!activeImport){results.textContent="استورد ملف المدرسين أولًا.";return;}if(q.length<2){results.replaceChildren();return;}
 const {data,error}=await storeSupabase.from("primary_delivery_teachers").select("id,import_id,teacher_name,teacher_code,phone,specialty,grade_group,administration,student_count,representative_day,representative_name,representative_code,area").eq("import_id",activeImport.id).or("teacher_name.ilike.%"+q+"%,teacher_code.ilike.%"+q+"%").order("teacher_name").limit(12);
 if(error)throw error;results.innerHTML=data.length?data.map(t=>'<button type="button" class="btn secondary" data-id="'+t.id+'">'+esc(t.teacher_name)+" — "+esc(t.specialty||"بدون تخصص")+" — "+esc(t.administration||"")+"</button>").join(""):"لا توجد أسماء مطابقة.";
 results.querySelectorAll("[data-id]").forEach(b=>b.addEventListener("click",()=>selectTeacher(data.find(t=>t.id===b.dataset.id))));
}
searchInput?.addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>searchTeachers(clean(searchInput.value)).catch(e=>say(e.message,true)),250);});
async function saveRows(teacher,subject,grades,date,specialtyUpdated=false){
 const allowed=subjectGrades[subject]||[];
 if(!allowed.length||grades.some(grade=>!allowed.includes(grade)))throw Error("الصف المحدد غير متاح لهذه المادة. العلوم والدراسات للصفوف الرابع إلى السادس فقط.");
 const {data:{session}}=await storeSupabase.auth.getSession();
 if(!session?.user)throw Error("جلسة المدير غير متاحة.");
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
async function fetchAllPages(makeQuery){
 const rows=[];for(let from=0; ;from+=1000){const {data,error}=await makeQuery().range(from,from+999);if(error)throw error;rows.push(...data);if(data.length<1000)break;}return rows;
}
let lastReportData={day:null,daily:[],all:[]};
function ensureReportActions(){
 const host=$("#primaryDeliveryLoadReport")?.parentElement;if(!host)return;
 if(!$("#primaryDeliveryExport")){const b=document.createElement("button");b.id="primaryDeliveryExport";b.type="button";b.className="btn primary";b.textContent="تحميل تقرير Excel";host.appendChild(b);b.addEventListener("click",()=>exportReport(false).catch(e=>say(e.message||"تعذر تجهيز ملف Excel.",true)));}
 if(!$("#primaryDeliveryShare")){const b=document.createElement("button");b.id="primaryDeliveryShare";b.type="button";b.className="btn secondary";b.textContent="مشاركة التقرير";host.appendChild(b);b.addEventListener("click",()=>exportReport(true).catch(e=>say(e.message||"تعذرت مشاركة التقرير.",true)));}
}
function makeWorkbook(){
 if(!window.XLSX)throw Error("مكتبة Excel غير متاحة.");
 const {day,daily}=lastReportData;
 const detail=daily.map(x=>{const t=x.primary_delivery_teachers||{};return {"المدرس":t.teacher_name||"—","كود المدرس":t.teacher_code||"","عدد الطلاب":t.student_count??"غير مسجل","المندوب":t.representative_name||"","المادة":x.subject,"الصف":gradeNames[x.grade-1]||x.grade,"عدد النسخ للجرد":1,"تاريخ التسليم":day,"وقت التسجيل":new Date(x.created_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})};});
 const inventory=new Map();for(const x of daily){const k=x.subject+"|"+x.grade;inventory.set(k,(inventory.get(k)||0)+1);}
 const inventoryRows=[...inventory.entries()].sort((a,b)=>a[0].localeCompare(b[0],"ar")).map(([k,count])=>{const [subject,grade]=k.split("|");return {"المادة":subject,"الصف":gradeNames[Number(grade)-1],"إجمالي النسخ للجرد":count};});
 const teachers=new Map();for(const x of daily){const t=x.primary_delivery_teachers||{},key=x.teacher_id;const prev=teachers.get(key)||{name:t.teacher_name||"—",code:t.teacher_code||"",students:t.student_count??"غير مسجل",count:0};prev.count+=1;teachers.set(key,prev);}
 const teacherRows=[...teachers.values()].sort((a,b)=>a.name.localeCompare(b.name,"ar")).map(t=>({"المدرس":t.name,"كود المدرس":t.code,"عدد الطلاب":t.students,"إجمالي اختيارات المادة والصف":t.count}));
 const wb=XLSX.utils.book_new();
 const add=(rows,name,headers)=>{const ws=XLSX.utils.json_to_sheet(rows,{header:headers});XLSX.utils.book_append_sheet(wb,ws,name);};
 add(detail,"تسليمات اليوم",["المدرس","كود المدرس","عدد الطلاب","المندوب","المادة","الصف","عدد النسخ للجرد","تاريخ التسليم","وقت التسجيل"]);
 add(inventoryRows,"إجمالي الجرد",["المادة","الصف","إجمالي النسخ للجرد"]);
 add(teacherRows,"ملخص المدرسين",["المدرس","كود المدرس","عدد الطلاب","إجمالي اختيارات المادة والصف"]);
 return wb;
}
async function exportReport(share){
 if(!lastReportData.day||lastReportData.day!==(reportDate.value||today()))await report();
 const wb=makeWorkbook(),day=lastReportData.day||reportDate.value||today();
 const bytes=XLSX.write(wb,{bookType:"xlsx",type:"array"});
 const file=new File([bytes],"تقرير-تسليمات-"+day+".xlsx",{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
 if(share&&navigator.share&&navigator.canShare?.({files:[file]})){
  await navigator.share({files:[file],title:"تقرير تسليمات سلاح التلميذ",text:"تقرير تسليمات المرحلة الابتدائية بتاريخ "+day});
  say("تم فتح قائمة المشاركة. اختر واتساب لإرسال التقرير.");
  return;
 }
 const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
 say(share?"المتصفح لا يدعم مشاركة الملف مباشرة؛ تم تنزيل التقرير ويمكن إرساله من واتساب.":"تم تنزيل تقرير Excel بثلاث أوراق: التسليمات، الجرد، وملخص المدرسين.");
}
async function report(){
 if(!activeImport)return;const day=reportDate.value||today();
 const relation="primary_delivery_teachers(teacher_name,student_count,teacher_code,representative_day,representative_name,representative_code,administration,area)";
 const daily=await fetchAllPages(()=>storeSupabase.from("primary_delivery_items").select("id,teacher_id,subject,grade,created_at,"+relation).eq("import_id",activeImport.id).eq("delivery_date",day).order("created_at",{ascending:false}));
 const all=await fetchAllPages(()=>storeSupabase.from("primary_delivery_items").select("subject,grade,teacher_id,"+relation).eq("import_id",activeImport.id));
 lastReportData={day,daily,all};
 reportBody.innerHTML=daily.length?daily.map(x=>{const t=x.primary_delivery_teachers||{};return "<tr><td>"+esc(t.teacher_name||"—")+"</td><td>"+esc(x.subject)+"</td><td>"+esc(gradeNames[x.grade-1]||x.grade)+"</td><td>"+esc(Number(t.student_count)>0?Number(t.student_count).toLocaleString("ar-EG"):"غير مسجل")+"</td><td>"+new Date(x.created_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})+"</td></tr>";}).join(""):'<tr><td colspan="5">لا توجد تسليمات في هذا اليوم.</td></tr>';
 const reportTable=reportBody.closest("table");if(reportTable){const head=reportTable.querySelector("thead tr");if(head)head.innerHTML="<th>اسم المدرس</th><th>المادة</th><th>الصف</th><th>عدد الطلاب</th><th>وقت التسجيل</th>";}
 const totals=new Map();for(const item of all){const key=item.subject+"|"+item.grade;totals.set(key,(totals.get(key)||0)+1);}
 const byTeacher=new Map();for(const item of all){const t=item.primary_delivery_teachers||{},key=item.teacher_id,prev=byTeacher.get(key)||{name:t.teacher_name||"غير معروف",students:t.student_count??"غير مسجل",count:0};prev.count+=1;byTeacher.set(key,prev);}
 const teacherNode=$("#primaryDeliveryTeacherTotals");if(teacherNode){const table=teacherNode.closest("table"),head=table?.querySelector("thead tr");if(head)head.innerHTML="<th>المدرس</th><th>عدد الطلاب</th><th>عدد اختيارات المادة والصف</th>";teacherNode.innerHTML=[...byTeacher.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,"ar")).map(t=>"<tr><td>"+esc(t.name)+"</td><td>"+esc(t.students)+"</td><td>"+t.count+"</td></tr>").join("")||'<tr><td colspan="3">لا توجد تسليمات.</td></tr>';}
 const totalNode=$("#primaryDeliveryTotals");if(totalNode){const rows=[...totals.entries()].sort((a,b)=>a[0].localeCompare(b[0],"ar")).map(([key,count])=>{const [subject,grade]=key.split("|");return "<tr><td>"+esc(subject)+"</td><td>"+gradeNames[Number(grade)-1]+"</td><td>"+count+"</td></tr>";});totalNode.innerHTML=rows.length?rows.join(""):'<tr><td colspan="3">لا توجد تسليمات مسجلة حتى الآن.</td></tr>';}
 const countNode=$("#primaryDeliveryTotalCount");if(countNode)countNode.textContent="إجمالي التسليمات المسجلة تراكميًا: "+all.length+" — تسليمات اليوم: "+daily.length;
 ensureReportActions();
}
$("#primaryDeliveryLoadReport")?.addEventListener("click",()=>report().catch(e=>say(e.message,true)));
async function handleCommand(question){
 if(!authorized||!activeImport)return {handled:false};
 const q=clean(question);if(!/(استلم|استلمت|تسلم|تسليم)/.test(q))return {handled:false};
 const choices=[["لغة إنجليزية",/(انجليزي|إنجليزي|الانجليزية|الإنجليزية)/],["رياضة",/(رياضة|رياضيات)/],["علوم",/علوم/],["دراسات",/دراسات/],["عربي",/(عربي|اللغة العربية)/]];
 const found=choices.find(x=>x[1].test(q));if(!found)return {handled:false};
 const subject=found[0], regs=[/(اولى|أولى|الأولى|الاولى|الأول|الاول|اول|1|١)/,/(تانية|ثانية|الثانية|التانية|الثاني|التاني|2|٢)/,/(تالتة|ثالثة|الثالثة|التالتة|الثالث|التالت|3|٣)/,/(رابعة|الرابعة|الرابع|4|٤)/,/(خامسة|الخامسة|الخامس|5|٥)/,/(سادسة|السادسة|السادس|6|٦)/];
 const grades=regs.map((r,i)=>r.test(q)?i+1:null).filter(Boolean).filter(n=>subjectGrades[subject].includes(n));
 if(!grades.length)return {handled:true,reply:"حدد الصفوف بوضوح؛ العلوم والدراسات متاحتان للصفوف الرابع والخامس والسادس."};
 let name=q.replace(/(الأستاذ|الاستاذ|أستاذ|استاذ|المدرس|مدرس|استلمت|استلم|تسلم|تسليم|انجليزي|إنجليزي|الانجليزية|الإنجليزية|رياضة|رياضيات|علوم|دراسات|عربي|اللغة العربية|اولى|أولى|الأولى|الاولى|الأول|الاول|اول|تانية|ثانية|الثانية|التانية|الثاني|التاني|تالتة|ثالثة|الثالثة|التالتة|الثالث|التالت|رابعة|الرابعة|الرابع|خامسة|الخامسة|الخامس|سادسة|السادسة|السادس|[0-9٠-٩])/g," ").replace(/[،,؛;.!؟?]/g," ").replace(/\s+/g," ").replace(/(?:^|\s)و(?=\s|$)/g," ").replace(/\s+/g," ").trim();
 if(name.length<3)return {handled:true,reply:"اكتب اسم المدرس بوضوح، مثل: الأستاذ أحمد محمد استلم عربي أولى وتانية."};
 const {data,error}=await storeSupabase.from("primary_delivery_teachers").select("id,import_id,teacher_name,teacher_code,specialty").eq("import_id",activeImport.id).or("teacher_name.ilike.%"+name+"%,teacher_code.ilike.%"+name+"%").limit(5);
 if(error)throw error;if(data.length!==1)return {handled:true,reply:data.length?"وجدت أكثر من مدرس مطابق. استخدم الاسم الثلاثي أو كود المدرس حتى لا أسجل للشخص الخطأ.":"لم أجد المدرس «"+name+"» في آخر ملف مستورد."};
 const t=data[0], list=grades.map(n=>gradeNames[n-1]).join(" و");
 const different=!!t.specialty&&!t.specialty.includes(subject)&&!(t.specialty==="عربي ودراسات"&&(subject==="عربي"||subject==="دراسات"))&&!(t.specialty==="رياضة وعلوم"&&(subject==="رياضة"||subject==="علوم"));
 const ok=window.confirm("تأكيد التسليم؟\nالمدرس: "+t.teacher_name+"\nالمادة: "+subject+"\nالصفوف: "+list+"\nالتاريخ: "+today()+(different?"\nالتخصص المسجل: "+t.specialty+"\nسيتم تحديثه إلى: "+subject:""));
 if(!ok)return {handled:true,reply:"تمام، لم أسجل أي بيانات."};
 if(different){const u=await storeSupabase.from("primary_delivery_teachers").update({specialty:subject}).eq("id",t.id);if(u.error)throw u.error;}
 const count=await saveRows(t,subject,grades,today(),different);await report();
 return {handled:true,reply:"تم تسجيل "+count+" تسليم جديد للأستاذ "+t.teacher_name+" — "+subject+" "+list+(different?"، وتم تحديث التخصص إلى "+subject:"")+(count<grades.length?"، والصفوف المسجلة مسبقًا لم تتكرر.":".")};
}
async function initialize(){
 if(!panel||panel.hidden)return;
 try{authorized=await auth();if(!authorized){say("القسم متاح بعد PIN والتحقق بالبصمة.",true);return;}
 dateInput.value=today();reportDate.value=today();drawGrades();ensureReportActions();await latest();if(activeImport)await report();say("تم التحقق من صلاحية المدير. الملفات محفوظة في مساحة خاصة.");}
 catch(e){authorized=false;say(e.message||"تعذر تهيئة القسم.",true);}
}
const observer=new MutationObserver(()=>{if(panel&&!panel.hidden)initialize();});
const main=$("#adminMain");if(main)observer.observe(main,{attributes:true,attributeFilter:["hidden"]});
window.primaryDeliveries={handleCommand:handleCommand,refresh:initialize,exportReport:exportReport};
