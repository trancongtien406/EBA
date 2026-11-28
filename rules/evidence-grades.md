# Mức bằng chứng

Quy tắc toàn cục, không phụ thuộc host (canonical; adapter dịch sang từng host). Áp dụng cho mọi agent và command.

## Quy tắc
- E0: văn bản gốc do EBA tự soạn, chưa kiểm chứng với nguồn ngoài.
- Khẳng định về thị trường/đối thủ phải có nguồn và ngày truy xuất; gán mức bằng chứng cho từng khẳng định.
- Tách rõ sự kiện, suy luận, giả định.
- Không nâng mức bằng chứng nếu chỉ đọc README; mô phỏng không được ghi là dữ liệu thật.
- Nếu bằng chứng yếu hoặc mâu thuẫn: nói rõ và không đưa ra kết luận mạnh.

## Thực thi
V0.1: quy tắc là văn bản hướng dẫn; việc thực thi bởi runtime/host chưa được kiểm chứng. Test harness kiểm tra các hành vi chính (xem `policies/`).
