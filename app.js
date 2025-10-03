(function(){
  function byId(id){ return document.getElementById(id); }
  const errorEl = () => byId('error');
  const statusEl = () => byId('status');
  const classSelect = () => byId('classSelect');
  const grid = () => byId('studentsGrid');

  function showError(msg){
    const el = errorEl();
    el.textContent = msg;
    el.style.display = 'block';
  }
  function clearError(){
    const el = errorEl();
    el.textContent = '';
    el.style.display = 'none';
  }
  function setStatus(msg){
    statusEl().textContent = msg || '';
  }

  function ensureConfig(){
    if (!window.supabase) {
      showError('Supabase client not loaded.');
      return null;
    }
    // Support both top-level const bindings and window.* assignments
    const supabaseUrlVal = (typeof supabaseUrl !== 'undefined') ? supabaseUrl : (window.supabaseUrl || '');
    const supabaseAnonKeyVal = (typeof supabaseAnonKey !== 'undefined') ? supabaseAnonKey : (window.supabaseAnonKey || '');
    const tenantIdVal = (typeof TENANT_ID !== 'undefined') ? TENANT_ID : (window.TENANT_ID || '');

    if (!supabaseUrlVal || !supabaseAnonKeyVal) {
      showError('Configure supabaseUrl and supabaseAnonKey in config.js');
      return null;
    }
    if (!tenantIdVal) {
      showError('TENANT_ID is missing in config.js');
      return null;
    }
    return {
      supabaseUrl: supabaseUrlVal,
      supabaseAnonKey: supabaseAnonKeyVal,
      tenantId: tenantIdVal
    };
  }

  function createClient(){
    const cfg = ensureConfig();
    if (!cfg) return null;
    return window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  }

  function classLabel(c){
    const parts = [c.class_name];
    if (c.section) parts.push(c.section);
    if (c.academic_year) parts.push(`(${c.academic_year})`);
    return parts.filter(Boolean).join(' ');
  }

  function cardHtml(stu){
    const dob = stu.dob ? new Date(stu.dob).toISOString().slice(0,10) : '';
    const father = stu.father_name || '';
    const params = new URLSearchParams({
      name: stu.name || '',
      gender: stu.gender || '',
      dob,
      admission_no: stu.admission_no || '',
      father: father || '',
    });
    const certUrl = `study_certificate.html?${params.toString()}`;
    return `
      <div class="student-card" data-url="${certUrl}">
        <div class="name">${stu.name || 'Unnamed Student'}</div>
        <div class="sub">Admission No: ${stu.admission_no || '-'}</div>
        ${dob ? `<div class="sub">DOB: ${dob}</div>` : ''}
      </div>
    `;
  }

  async function loadClasses(client, tenantId){
    setStatus('Loading classes...');
    const { data, error } = await client
      .from('classes')
      .select('id, class_name, section, academic_year')
      .eq('tenant_id', tenantId)
      .order('class_name', { ascending: true })
      .order('section', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  function renderClassOptions(classes){
    const sel = classSelect();
    sel.innerHTML = '<option value="" selected disabled>Select a class</option>' +
      classes.map(c => `<option value="${c.id}">${classLabel(c)}</option>`).join('');
  }

  async function loadStudents(client, tenantId, classId){
    setStatus('Loading students...');
    // First: fetch students (with a possible direct linked parent via parent_id)
    const { data: students, error } = await client
      .from('students')
      // Disambiguate parent relationship using the FK from students.parent_id -> parents.id
      .select('id, name, admission_no, dob, gender, parent:parents!students_parent_id_fkey(name, relation)')
      .eq('tenant_id', tenantId)
      .eq('class_id', classId)
      .order('name', { ascending: true });
    if (error) throw error;

    const list = students || [];
    const ids = list.map(s => s.id).filter(Boolean);

    // Second: fetch Father's name using reverse relation (parents.student_id -> students.id)
    const fatherMap = new Map();
    if (ids.length){
      const { data: fathers, error: fathersErr } = await client
        .from('parents')
        .select('student_id, name, relation, tenant_id')
        .eq('tenant_id', tenantId)
        .eq('relation', 'Father')
        .in('student_id', ids);
      if (!fathersErr && fathers) {
        fathers.forEach(p => {
          if (p && p.student_id && !fatherMap.has(p.student_id)) {
            fatherMap.set(p.student_id, p.name || '');
          }
        });
      } else if (fathersErr) {
        console.warn('Father fetch error:', fathersErr);
      }
    }

    // Merge father name preference: reverse relation > direct parent if relation = Father
    return list.map(s => {
      const viaReverse = fatherMap.get(s.id);
      const viaDirect = (s.parent && s.parent.relation === 'Father') ? (s.parent.name || '') : '';
      return { ...s, father_name: viaReverse || viaDirect || '' };
    });
  }

  function renderStudents(students){
    const container = grid();
    if (!students.length){
      container.innerHTML = '<div class="sub">No students found for this class.</div>';
      setStatus('');
      return;
    }
    container.innerHTML = students.map(cardHtml).join('');
    container.querySelectorAll('.student-card').forEach(card => {
      card.addEventListener('click', () => {
        const url = card.getAttribute('data-url');
        window.open(url, '_blank');
      });
    });
    setStatus(`${students.length} student(s)`);
  }

  async function bootstrap(){
    try{
      clearError();
      const client = createClient();
      if (!client) return;
      const cfg = ensureConfig();
      const classes = await loadClasses(client, cfg.tenantId);
      renderClassOptions(classes);
      setStatus(`${classes.length} class(es)`);

      classSelect().addEventListener('change', async (e) => {
        try{
          clearError();
          const classId = e.target.value;
          const students = await loadStudents(client, cfg.tenantId, classId);
          renderStudents(students);
        } catch (err){
          console.error(err);
          showError(`Error loading students: ${err.message || err}`);
          setStatus('');
        }
      });
    } catch (err){
      console.error(err);
      showError(`Error: ${err.message || err}`);
      setStatus('');
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
