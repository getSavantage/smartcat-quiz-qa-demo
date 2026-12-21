// version: 7.12.0.a.1.7.4
// sha: 1e674b1a5d9caf3a2eb757f1c1ed24f1362b7ef1
function SetBookmark(){var o=window.parent,t=window.location.href;o.SetBookmark(t.substring(t.toLowerCase().lastIndexOf("/scormcontent/")+14,t.length),document.title),o.CommitData()}SetBookmark();